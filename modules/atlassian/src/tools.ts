// Lead-only Atlassian tools (M3): atlassian_connect (the "no access → prompt → connect" flow),
// jira_issue, jira_search. Confluence (M5) and the two gated writes (M6) extend the same factory.
import { NOT_ANSWERED_CANCELLED, type Tool, type ToolExecCtx } from "@stewart/tools";
import { questionPrompt, type Interaction } from "@stewart/interaction";
import { errorMessage, type Json, type ToolCall } from "@stewart/kernel";
import { getIssue, searchIssues, getTransitions, addComment, transitionIssue } from "./jira.js";
import { getPage, listChildren, searchPages } from "./confluence.js";
import { isJiraKey, normalizeJiraKey, parseConfluenceUrl } from "./types.js";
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
  return [atlassianConnectTool(deps), jiraIssueTool(deps), jiraSearchTool(deps), confluencePageTool(deps), confluenceSearchTool(deps), jiraCommentTool(deps), jiraTransitionTool(deps)];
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
        return `Connected (${connected.join(", ")}). Atlassian tools (jira_issue, jira_search, confluence_page, confluence_search, jira_comment, jira_transition) will be available on the next turn; ask the user to continue.`;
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

interface PageView { id: string; title: string; spaceKey?: string; url: string; body: string | null; children?: { id: string; title: string; url: string }[] }

function renderPage(p: PageView): string {
  const lines: string[] = [];
  lines.push(`${p.id}: ${p.title}`);
  if (p.spaceKey) lines.push(`Space: ${p.spaceKey}`);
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
function screenCommentBody(body: string, ctx: ToolExecCtx | undefined): void {
  if (!ctx?.projectText) return;
  const r = ctx.projectText(body, "unknown");
  if (r.status !== "clean") throw new Error("comment not posted: the body contains a secret");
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
      screenCommentBody(body, ctx);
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

/** Find `tid` in the issue's live allowed transitions; refuses (with the allowed set listed) when absent. */
function allowedTransition(transitions: JiraTransition[], k: string, tid: string): JiraTransition {
  const t = transitions.find((x) => x.id === tid);
  if (!t) {
    const allowed = transitions.map((x) => `${x.id} (${x.name} → ${x.toStatus})`).join(", ") || "(none)";
    throw new Error(`Invalid transitionId '${tid}' for ${k}. Allowed: ${allowed}`);
  }
  return t;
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
