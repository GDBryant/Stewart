// Lead-only Atlassian tools (M3): atlassian_connect (the "no access → prompt → connect" flow),
// jira_issue, jira_search. Confluence (M5) and the two gated writes (M6) extend the same factory.
import { NOT_ANSWERED_CANCELLED, type Tool, type ToolExecCtx } from "@stewart/tools";
import { questionPrompt, type Interaction } from "@stewart/interaction";
import { errorMessage, type Json, type ToolCall } from "@stewart/kernel";
import { resolveAssigneeId } from "./assignee.js";
import { resolveCreateIssueType } from "./createmeta.js";
import { getIssue, searchIssues, getTransitions, getIssueStatus, addComment, transitionIssue, createIssue, getIssueDescription, getIssueSummary, updateIssueDescription, updateIssueSummary } from "./jira.js";
import { getPage, listChildren, searchPages, getPageWriteState, putPage } from "./confluence.js";
import { markdownToStorageXml } from "./storage-xml.js";
import { isJiraKey, normalizeJiraKey, parseConfluenceUrl, AtlassianError } from "./types.js";
import type { AtlassianClient } from "./client.js";
import { formatAtlassianError, projectOutput } from "./format.js";
import type { AtlassianCredentials } from "./credentials.js";
import type { JiraIssue, JiraSearchRow, JiraTransition, ConfluenceSearchRow } from "./types.js";

export interface AtlassianToolDeps {
  credentials: AtlassianCredentials;
  interaction: Interaction;
  sessionId: string;
  runId: string;
  roleId: string;
}

const SKIP_MESSAGE = "Atlassian is not available. Do not invent ticket or page content; ask the user to paste it.";
const PLAN_HINT = "To turn this into a plan, load_skill atlassian-plan first.";

export function atlassianTools(deps: AtlassianToolDeps): Tool[] {
  const anyConnected = deps.credentials.status().some((s) => s.state === "connected");
  if (!anyConnected) return [atlassianConnectTool(deps)];
  return [atlassianConnectTool(deps), jiraIssueTool(deps), jiraSearchTool(deps), confluencePageTool(deps), confluenceSearchTool(deps), jiraCommentTool(deps), jiraTransitionTool(deps), jiraMoveStatusTool(deps), confluenceWritePageTool(deps), jiraCreateIssueTool(deps), jiraEditDescriptionTool(deps), jiraEditSummaryTool(deps)];
}

/** D16/D21 preview: per-issue category `ATLASSIAN:<KEY>` (invalid key → bare `ATLASSIAN`), external group `ATLASSIAN`. */
function atlassianWritePreview(key: string): { kind: "other"; category: string; external: { group: string } } {
  const valid = isJiraKey(String(key ?? ""));
  return { kind: "other", category: valid ? `ATLASSIAN:${normalizeJiraKey(String(key))}` : "ATLASSIAN", external: { group: "ATLASSIAN" } };
}

/** Resolve a client for the requested site (or the single connected site); maps failures to an actionable message. */
function resolveClient(deps: AtlassianToolDeps, site?: string): { client: AtlassianClient; ref: string } {
  try {
    return deps.credentials.clientFor(site?.trim() || undefined);
  } catch (e) {
    throw new Error(formatAtlassianError(e));
  }
}

function atlassianConnectTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "atlassian_connect",
      description: `Connect an Atlassian (Jira + Confluence Cloud) site so its tickets and pages can be read. Call this when no Atlassian site is connected and the user references a ticket or page. ${PLAN_HINT}`,
      parameters: {
        type: "object",
        properties: { reason: { type: "string", description: "Why Atlassian access is needed, in the user's own words." } },
        required: ["reason"],
        additionalProperties: false,
      },
    },
    requiresApproval: false,
    awaitsUser: true,
    execute: async (args, _preview, signal) => {
      const reason = String(args.reason ?? "").trim() || "the requested Atlassian content";
      if (deps.credentials.isSkipped(deps.sessionId)) return SKIP_MESSAGE;
      const sites = deps.credentials.status();
      const rejected = sites.find((s) => s.state === "not_authenticated");
      const text = rejected
        ? `Stewart needs Atlassian access for ${reason}. The API token for ${rejected.ref} was rejected or has expired. Replace it in Settings → Integrations.`
        : `Stewart needs Atlassian access for ${reason}. Add your site in Settings → Integrations.`;
      const outcome = await deps.interaction.ask(questionPrompt("atlassian_access", text, ["I've connected it", "Skip"]), { runId: deps.runId, roleId: deps.roleId }, signal);
      if (outcome.kind === "withdrawn") return NOT_ANSWERED_CANCELLED;
      const answer = outcome.value;
      if (answer === "Skip") {
        deps.credentials.markSkipped(deps.sessionId);
        return SKIP_MESSAGE;
      }
      const connected = deps.credentials.status().filter((s) => s.state === "connected").map((s) => s.ref);
      if (connected.length) {
        return `Connected (${connected.join(", ")}). Atlassian tools (jira_issue, jira_search, confluence_page, confluence_search, jira_comment, jira_transition, confluence_write_page, jira_create_issue, jira_edit_description, jira_edit_summary) will be available on the next turn; ask the user to continue.`;
      }
      return "No Atlassian site is connected yet. Add your site in Settings → Integrations, or skip.";
    },
  };
}

function issueFields(issue: JiraIssue): string[] {
  const lines: string[] = [];
  lines.push(`${issue.key}: ${issue.summary}`);
  lines.push(`Status: ${issue.status}${issue.statusCategory ? ` (${issue.statusCategory})` : ""}`);
  if (issue.type) lines.push(`Type: ${issue.type}`);
  if (issue.assignee) lines.push(`Assignee: ${issue.assignee}`);
  if (issue.reporter) lines.push(`Reporter: ${issue.reporter}`);
  if (issue.parentKey) lines.push(`Parent: ${issue.parentKey}`);
  if (issue.labels.length) lines.push(`Labels: ${issue.labels.join(", ")}`);
  lines.push(`URL: ${issue.url}`);
  return lines;
}

function renderIssue(issue: JiraIssue): string {
  const lines = issueFields(issue);
  if (issue.description) lines.push("", "Description:", issue.description);
  if (issue.comments.length) {
    lines.push("", `Comments (${issue.comments.length}):`);
    for (const c of issue.comments) lines.push(`- [${c.created}] ${c.author}: ${c.body}`);
  }
  if (issue.transitions.length) {
    lines.push("", "Available transitions:");
    for (const t of issue.transitions) lines.push(`- ${t.id}: ${t.name} → ${t.toStatus}`);
  }
  return lines.join("\n");
}

function jiraIssueTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_issue",
      description: `Read a Jira issue by key (summary, description, status, assignee, reporter, parent, labels, newest comments and available transitions). ${PLAN_HINT}`,
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The Jira issue key, e.g. PROJ-123." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["key"],
        additionalProperties: false,
      },
    },
    requiresApproval: false,
    parallel: true,
    execute: async (args, _preview, signal, ctx) => {
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const issue = await getIssue(client, String(args.key), { maxComments: 10 }, signal);
        return projectOutput(renderIssue(issue), ctx);
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

function renderSearch(rows: JiraSearchRow[], next?: string): string {
  if (!rows.length) return "No issues matched.";
  const lines = ["key | status | assignee | summary", "---|---|---|---"];
  for (const r of rows) lines.push(`${r.key} | ${r.status} | ${r.assignee ?? "—"} | ${r.summary}`);
  if (next) lines.push("", `(more results available; next page token: ${next})`);
  return lines.join("\n");
}

interface PageView { id: string; title: string; spaceKey?: string; version?: number; url: string; body: string | null; children?: { id: string; title: string; url: string }[] }

function renderPage(p: PageView): string {
  const lines: string[] = [];
  lines.push(`${p.id}: ${p.title}`);
  if (p.spaceKey) lines.push(`Space: ${p.spaceKey}${p.version !== undefined ? ` (version ${p.version})` : ""}`);
  lines.push(`URL: ${p.url}`);
  if (p.children?.length) {
    lines.push("", `Children (${p.children.length}):`);
    for (const c of p.children) lines.push(`- ${c.id}: ${c.title} (${c.url})`);
  }
  lines.push("", "Body:");
  lines.push(p.body ?? "(body not returned by the API — no view permission, or empty page; do not guess the content)");
  return lines.join("\n");
}

function confluencePageTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "confluence_page",
      description: `Read a Confluence page (title, space, body as text, direct children). Accepts a page id or a full page URL. ${PLAN_HINT}`,
      parameters: {
        type: "object",
        properties: {
          page: { type: "string", description: "Confluence page id, or a full https://<site>.atlassian.net/wiki/... page URL." },
          site: { type: "string", description: "Optional site host to use when several are connected (required for a bare page id)." },
        },
        required: ["page"],
        additionalProperties: false,
      },
    },
    requiresApproval: false,
    parallel: true,
    execute: async (args, _preview, signal, ctx) => {
      const page = String(args.page ?? "").trim();
      if (!page) throw new Error("confluence_page needs a page id or URL");
      try {
        let { client, ref } = resolveClient(deps, String(args.site ?? ""));
        let pageId: string;
        if (/^\d+$/.test(page)) {
          pageId = page;
        } else {
          const parsed = parseConfluenceUrl(page);
          pageId = parsed.pageId;
          if (parsed.siteRef !== ref) ({ client } = resolveClient(deps, parsed.siteRef));
        }
        const p = await getPage(client, pageId, signal);
        const children = await listChildren(client, pageId, signal);
        return projectOutput(renderPage({ ...p, children }), ctx);
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

function renderSearchRows(rows: ConfluenceSearchRow[], next?: string, totalSize?: number): string {
  if (!rows.length) return "No pages matched.";
  const lines = ["id | space | title", "---|---|---"];
  for (const r of rows) lines.push(`${r.id} | ${r.spaceKey ?? "—"} | ${r.title}`);
  if (totalSize !== undefined) lines.push("", `(${rows.length} of ${totalSize} matches)`);
  if (next) lines.push("", `(more results available; next start: ${next})`);
  return lines.join("\n");
}

function confluenceSearchTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "confluence_search",
      description: "Search Confluence pages with CQL and return a compact list (id, space, title).",
      parameters: {
        type: "object",
        properties: {
          cql: { type: "string", description: "The CQL query, e.g. 'type = page AND title ~ \"report\"'." },
          maxResults: { type: "integer", description: "Page size, 1-25 (default 15)." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["cql"],
        additionalProperties: false,
      },
    },
    requiresApproval: false,
    parallel: true,
    execute: async (args, _preview, signal, ctx) => {
      const raw = Number(args.maxResults);
      const maxResults = Number.isFinite(raw) ? Math.min(Math.max(Math.round(raw), 1), 25) : 15;
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const page = await searchPages(client, String(args.cql ?? ""), { maxResults }, signal);
        return projectOutput(renderSearchRows(page.results, page.next, page.totalSize), ctx);
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

/** D17: refuse a body the projector flags before any network call. */
function screenWriteBody(body: string, ctx: ToolExecCtx | undefined): void {
  if (!ctx?.projectText) return;
  const r = ctx.projectText(body, "unknown");
  if (r.status !== "clean") throw new Error("write refused: the body contains a secret");
}

function jiraCommentTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_comment",
      description: "Add a comment to a Jira issue. The comment is posted as plain text; only call this when the user asked for that specific comment.",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The Jira issue key, e.g. PROJ-123." },
          body: { type: "string", description: "The comment text." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["key", "body"],
        additionalProperties: false,
      },
    },
    requiresApproval: true,
    category: "ATLASSIAN",
    preview: async (args) => atlassianWritePreview(String(args.key ?? "")),
    execute: async (args, _preview, signal, ctx) => {
      const key = String(args.key ?? "");
      if (!isJiraKey(key)) throw new Error(`invalid Jira issue key: '${key}'`);
      const k = normalizeJiraKey(key);
      const body = String(args.body ?? "");
      if (!body.trim()) throw new Error("jira_comment needs a non-empty body");
      screenWriteBody(body, ctx);
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const r = await addComment(client, k, body, signal);
        return `Comment added to ${k} (id: ${r.id}).`;
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

function requireJiraKey(args: Json): string {
  const key = String(args.key ?? "");
  if (!isJiraKey(key)) throw new Error(`invalid Jira issue key: '${key}'`);
  return normalizeJiraKey(key);
}

function jiraTransitionTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_transition",
      description: "Move a Jira issue to another status via a workflow transition. The transitionId must be one of the issue's current available transitions (see jira_issue).",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The Jira issue key, e.g. PROJ-123." },
          transitionId: { type: "string", description: "The workflow transition id to apply." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["key", "transitionId"],
        additionalProperties: false,
      },
    },
    requiresApproval: true,
    category: "ATLASSIAN",
    preview: async (args) => atlassianWritePreview(String(args.key ?? "")),
    execute: async (args, _preview, signal, _ctx) => {
      const k = requireJiraKey(args);
      const tid = String(args.transitionId ?? "");
      if (!tid) throw new Error("jira_transition needs a transitionId");
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const t = allowedTransition(await getTransitions(client, k, signal), k, tid);
        await transitionIssue(client, k, tid, signal);
        return `Transitioned ${k} via ${t.name} → ${t.toStatus}.`;
      } catch (e) {
        throw new Error(e instanceof Error && e.message.startsWith("Invalid transitionId") ? e.message : formatAtlassianError(e));
      }
    },
  };
}

const LEAVE_AS_IS = "Leave as is";

/** Distinct live `toStatus` names (server order, deduped) + "Leave as is". */
function moveStatusOptions(transitions: JiraTransition[]): string[] {
  const seen = new Set<string>();
  const statuses: string[] = [];
  for (const t of transitions) {
    if (t.toStatus && !seen.has(t.toStatus)) { seen.add(t.toStatus); statuses.push(t.toStatus); }
  }
  return [...statuses, LEAVE_AS_IS];
}

/** Read-only helper (ASD-5): offer the live workflow statuses as a prompt and return the transitionId to
 *  hand to the approval-gated jira_transition — no write happens here. */
function jiraMoveStatusTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_move_status",
      description: "Offer to move a Jira issue to its next status: fetches the issue's live workflow transitions and asks the user which status to move to (or leave it as is). Read-only — returns the transitionId to pass to the approval-gated jira_transition.",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The Jira issue key, e.g. PROJ-123." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["key"],
        additionalProperties: false,
      },
    },
    requiresApproval: false,
    awaitsUser: true,
    execute: async (args, _preview, signal) => {
      const k = requireJiraKey(args);
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const [status, transitions] = await Promise.all([getIssueStatus(client, k, signal), getTransitions(client, k, signal)]);
        if (!transitions.length) return `No status move available from ${status || "the current status"} for ${k}.`;
        const outcome = await deps.interaction.ask(
          questionPrompt("jira_status", `Move to status ${k} (currently ${status})?`, moveStatusOptions(transitions)),
          { runId: deps.runId, roleId: deps.roleId }, signal,
        );
        if (outcome.kind === "withdrawn") return NOT_ANSWERED_CANCELLED;
        if (outcome.value === LEAVE_AS_IS) return `${k} left as is (currently ${status}); no transition performed.`;
        const t = transitions.find((x) => x.toStatus === outcome.value);
        return `Transition ready: use jira_transition with key ${k}, transitionId ${t?.id ?? ""} (→ ${outcome.value}).`;
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

/** Find `tid` in the issue's live allowed transitions; refuses (with the allowed set listed) when absent. */
function allowedTransition(transitions: JiraTransition[], k: string, tid: string): JiraTransition {
  const t = transitions.find((x) => x.id === tid);
  if (!t) {
    const allowed = transitions.map((x) => `${x.id} (${x.name} → ${x.toStatus})`).join(", ") || "(none)";
    throw new Error(`Invalid transitionId '${tid}' for ${k}. Allowed: ${allowed}`);
  }
  return t;
}

/** D16/D21 preview: per-page category `ATLASSIAN:PAGE:<id>` (invalid id → bare `ATLASSIAN`), external group `ATLASSIAN`. */
function pageWritePreview(page: string): { kind: "other"; category: string; external: { group: string } } {
  const valid = /^\d+$/.test(String(page ?? ""));
  return { kind: "other", category: valid ? `ATLASSIAN:PAGE:${String(page)}` : "ATLASSIAN", external: { group: "ATLASSIAN" } };
}

/** Resolve the client + page id from a bare id or a full page URL (a URL's site wins over the requested one). */
function resolvePageTarget(deps: AtlassianToolDeps, page: string, site: string): { client: AtlassianClient; pageId: string } {
  const { client, ref } = resolveClient(deps, site);
  if (/^\d+$/.test(page)) return { client, pageId: page };
  const parsed = parseConfluenceUrl(page);
  if (parsed.siteRef === ref) return { client, pageId: parsed.pageId };
  return { client: resolveClient(deps, parsed.siteRef).client, pageId: parsed.pageId };
}

interface PageWriteReq { page: string; title: string; body: string; site: string }

/** Ask the user to confirm a write to a page whose body came back empty; false when the answer is not "Write it". */
function confirmEmptyPage(deps: AtlassianToolDeps, pageId: string, title: string, signal: AbortSignal): Promise<boolean> {
  return deps.interaction.ask(
    questionPrompt("confluence_write", `Page ${pageId} ("${title}") has an empty body — the write will start the page from scratch. Continue?`, ["Write it", "Cancel"]),
    { runId: deps.runId, roleId: deps.roleId }, signal,
  ).then((o) => o.kind === "answered" && o.value === "Write it");
}

/** The write flow: GET state → confirm when the body is empty → PUT the storage-converted body. */
async function doConfluenceWrite(deps: AtlassianToolDeps, req: PageWriteReq, signal: AbortSignal): Promise<string> {
  const { client, pageId } = resolvePageTarget(deps, req.page, req.site);
  const st = await getPageWriteState(client, pageId, signal);
  if (st.previousBodyWasEmpty && !(await confirmEmptyPage(deps, pageId, req.title, signal))) throw new Error("write refused: the page body was empty and the user did not confirm");
  const r = await putPage(client, pageId, { ...st, title: req.title, storage: markdownToStorageXml(req.body) }, signal);
  return `Page ${pageId} written (version ${st.previousVersion} → ${r.version}; ${st.previousBodyWasEmpty ? "body was empty" : "previous body replaced"}): https://${client.baseUrl.replace("https://", "")}/wiki/pages/viewpage.action?pageId=${pageId}`;
}



function confluenceWritePageTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "confluence_write_page",
      description: "Replace a Confluence page's body. Body is markdown (headings, bold/italic/code, links, lists, fenced code, tables); unknown syntax becomes plain text. The whole page body is replaced; only call this when the user asked to write or update that page.",
      parameters: {
        type: "object",
        properties: {
          page: { type: "string", description: "Confluence page id, or a full https://<site>.atlassian.net/wiki/... page URL." },
          title: { type: "string", description: "The page title to save with the body." },
          body: { type: "string", description: "The new page body in markdown. Replaces the existing body entirely." },
          site: { type: "string", description: "Optional site host to use when several are connected (required for a bare page id)." },
        },
        required: ["page", "title", "body"],
        additionalProperties: false,
      },
    },
    requiresApproval: true,
    awaitsUser: true,
    category: "ATLASSIAN",
    preview: async (args) => pageWritePreview(String(args.page ?? "")),
    execute: async (args, _preview, signal, ctx) => {
      const page = String(args.page ?? "").trim();
      const title = String(args.title ?? "").trim();
      const body = String(args.body ?? "");
      if (!page) throw new Error("confluence_write_page needs a page id or URL");
      if (!title) throw new Error("confluence_write_page needs a title");
      if (!body.trim()) throw new Error("confluence_write_page needs a non-empty body");
      screenWriteBody(body, ctx);
      try {
        return await doConfluenceWrite(deps, { page, title, body, site: String(args.site ?? "") }, signal);
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

/** Coerce + validate the create-issue tool args (throws before any network call). */
function createIssueArgs(args: Record<string, unknown>): { project: string; summary: string; description?: string; issuetype?: string; assignee?: string; site: string } {
  const project = String(args.project ?? "").trim();
  const summary = String(args.summary ?? "");
  if (!project) throw new Error("jira_create_issue needs a project key");
  if (!summary.trim()) throw new Error("jira_create_issue needs a non-empty summary");
  return {
    project,
    summary,
    description: args.description === undefined ? undefined : String(args.description ?? ""),
    issuetype: args.issuetype === undefined ? undefined : String(args.issuetype).trim(),
    assignee: args.assignee === undefined ? undefined : String(args.assignee),
    site: String(args.site ?? ""),
  };
}

/** Resolve the issue type (always set, ASD-8 follow-up) then POST the create. The type comes from the project's
 *  createmeta list; when that list is unreadable it falls back to Bug (text mentions "bug") else Story and
 *  the POST proceeds. A named type the project lacks, or a required field the tool cannot supply, throws
 *  before any POST. */
async function createIssueNow(
  deps: AtlassianToolDeps,
  o: { project: string; summary: string; description?: string; issuetype?: string; assignee?: string; site: string },
  signal: AbortSignal,
): Promise<string> {
  const { client } = resolveClient(deps, o.site);
  let resolved;
  try {
    resolved = await resolveCreateIssueType(client, o.project, { issuetype: o.issuetype, text: `${o.summary}\n${o.description ?? ""}` }, signal);
  } catch (e) {
    throw new Error(`Issue-type check failed for project ${o.project}: ${formatAtlassianError(e)} No issue was created.`);
  }
  if (resolved.unfillable.length) {
    throw new Error(`project ${o.project} requires the field(s) ${resolved.unfillable.join(", ")} for issue type '${resolved.issuetype}', which jira_create_issue cannot supply. No issue was created.`);
  }
  const assigneeId = o.assignee?.trim() ? await resolveAssigneeId(client, o.project, o.assignee, signal) : undefined;
  const r = await createIssue(client, {
    project: o.project,
    summary: o.summary,
    ...(o.description !== undefined ? { description: o.description } : {}),
    issuetype: resolved.issuetype,
    ...(assigneeId ? { assigneeId } : {}),
  }, signal);
  return `Created ${r.key}: ${r.url}`;
}

/** Ask the user to confirm a write to an issue whose description came back empty; false when the answer is not "Write it". */
function confirmEmptyDescription(deps: AtlassianToolDeps, key: string, signal: AbortSignal): Promise<boolean> {
  return deps.interaction.ask(
    questionPrompt("jira_write", `Issue ${key} has an empty description — the write will create it from scratch. Continue?`, ["Write it", "Cancel"]),
    { runId: deps.runId, roleId: deps.roleId }, signal,
  ).then((o) => o.kind === "answered" && o.value === "Write it");
}

function jiraCreateIssueTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_create_issue",
      description: "Create a Jira issue in a project. description is markdown (headings, bold/italic/code, links, lists, fenced code, tables); unknown syntax becomes plain text. Only call this when the user asked to create that specific ticket. An issuetype is always sent: the project's own type list is read first; if it cannot be read, Story is used (Bug when the summary/description mentions \"bug\"). Fails (no issue is created) when a named type is not in the project's list or the type needs fields this tool cannot supply.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "The project key, e.g. ASD." },
          summary: { type: "string", description: "The issue summary (title)." },
          description: { type: "string", description: "Optional issue description in markdown." },
          issuetype: { type: "string", description: "Optional issue type name, chosen by the kind of work: Story for features, Bug for defect reports, Task for small work, Epic for a large task with possible sub-tasks only. When omitted: Bug if the text mentions \"bug\", else Story. A name the project does not offer fails with the valid list and no issue is created." },
          assignee: { type: "string", description: "Optional assignee: display name, email or accountId. Resolved to an accountId among the project's assignable users; an ambiguous or unknown name fails with no issue created." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["project", "summary"],
        additionalProperties: false,
      },
    },
    requiresApproval: true,
    category: "ATLASSIAN",
    // No key exists yet, so the preview always uses the bare group category.
    preview: async () => ({ kind: "other", category: "ATLASSIAN", external: { group: "ATLASSIAN" } }),
    execute: async (args, _preview, signal, ctx) => {
      const o = createIssueArgs(args);
      screenWriteBody(`${o.summary}\n${o.description ?? ""}`, ctx);
      try {
        return await createIssueNow(deps, o, signal);
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

function jiraEditDescriptionTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_edit_description",
      description: "Replace a Jira issue's description. description is markdown (headings, bold/italic/code, links, lists, fenced code, tables); unknown syntax becomes plain text. The whole description is replaced; only call this when the user asked to write or update that ticket's description.",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The Jira issue key, e.g. PROJ-123." },
          description: { type: "string", description: "The new description in markdown. Replaces the existing description entirely." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["key", "description"],
        additionalProperties: false,
      },
    },
    requiresApproval: true,
    category: "ATLASSIAN",
    preview: async (args) => atlassianWritePreview(String(args.key ?? "")),
    execute: async (args, _preview, signal, ctx) => {
      const k = requireJiraKey(args);
      const description = String(args.description ?? "");
      if (!description.trim()) throw new Error("jira_edit_description needs a non-empty description");
      screenWriteBody(description, ctx);
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const st = await getIssueDescription(client, k, signal);
        if (st.empty && !(await confirmEmptyDescription(deps, k, signal))) throw new Error("write refused: the description was empty and the user did not confirm");
        await updateIssueDescription(client, k, description, signal);
        return `Description ${st.empty ? "set on" : "replaced for"} ${k} (previous description was ${st.empty ? "empty" : "replaced"}).`;
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

function jiraEditSummaryTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_edit_summary",
      description: "Replace a Jira issue's summary. The summary is replaced entirely; only call this when the user asked to rename or retitle that specific issue.",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "The Jira issue key, e.g. PROJ-123." },
          summary: { type: "string", description: "The new summary. Replaces the existing summary entirely." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["key", "summary"],
        additionalProperties: false,
      },
    },
    requiresApproval: true,
    category: "ATLASSIAN",
    preview: async (args) => atlassianWritePreview(String(args.key ?? "")),
    execute: async (args, _preview, signal, ctx) => {
      const k = requireJiraKey(args);
      const summary = String(args.summary ?? "");
      if (!summary.trim()) throw new Error("jira_edit_summary needs a non-empty summary");
      screenWriteBody(summary, ctx);
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const prev = await getIssueSummary(client, k, signal);
        await updateIssueSummary(client, k, summary, signal);
        return `Summary replaced for ${k} (was: "${prev}")`;
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}

function jiraSearchTool(deps: AtlassianToolDeps): Tool {
  return {
    spec: {
      name: "jira_search",
      description: "Search Jira issues with JQL and return a compact list (key, status, assignee, summary).",
      parameters: {
        type: "object",
        properties: {
          jql: { type: "string", description: "The JQL query, e.g. 'project = PROJ AND status = In Progress'." },
          maxResults: { type: "integer", description: "Page size, 1-50 (default 20)." },
          site: { type: "string", description: "Optional site host to use when several are connected." },
        },
        required: ["jql"],
        additionalProperties: false,
      },
    },
    requiresApproval: false,
    parallel: true,
    execute: async (args, _preview, signal, ctx) => {
      const jql = String(args.jql ?? "").trim();
      if (!jql) throw new Error("jira_search needs a non-empty JQL query");
      const raw = Number(args.maxResults);
      const maxResults = Number.isFinite(raw) ? Math.min(Math.max(Math.round(raw), 1), 50) : 20;
      try {
        const { client } = resolveClient(deps, String(args.site ?? ""));
        const page = await searchIssues(client, jql, { maxResults }, signal);
        return projectOutput(renderSearch(page.results, page.next), ctx);
      } catch (e) {
        throw new Error(formatAtlassianError(e));
      }
    },
  };
}
