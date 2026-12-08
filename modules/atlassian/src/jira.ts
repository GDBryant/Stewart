// Jira REST v3 adapters. All endpoint shapes verified live in M0 (modules/atlassian/README.md);
// create/description-update shapes verified live in M1 (ASD-3, see README).
import type { AtlassianClient } from "./client.js";
import { adfToText, textToAdf } from "./adf.js";
import { markdownToAdf } from "./adf-md.js";
import { AtlassianError, normalizeJiraKey, type JiraComment, type JiraIssue, type JiraSearchRow, type JiraTransition, type Page } from "./types.js";

const enc = encodeURIComponent;

interface AdfDoc { type?: string; content?: unknown[] }

function displayName(u: unknown): string | undefined {
  if (!u || typeof u !== "object") return undefined;
  const n = (u as Record<string, unknown>)["displayName"];
  return typeof n === "string" ? n : undefined;
}

interface RawComment { id?: unknown; author?: unknown; created?: unknown; body?: unknown }
function toComment(c: RawComment): JiraComment {
  return {
    id: String(c.id ?? ""),
    author: displayName(c.author) ?? "unknown",
    created: typeof c.created === "string" ? c.created : "",
    body: adfToText(c.body),
  };
}

/** GET /rest/api/3/myself → { accountId, displayName }. */
export async function myself(client: AtlassianClient, signal?: AbortSignal): Promise<{ accountId: string; displayName: string }> {
  const r = await client.getJson<Record<string, unknown>>("/rest/api/3/myself", signal);
  return { accountId: String(r["accountId"] ?? ""), displayName: String(r["displayName"] ?? "") };
}

async function getComments(client: AtlassianClient, key: string, maxResults: number, signal?: AbortSignal): Promise<JiraComment[]> {
  const r = await client.getJson<{ comments?: RawComment[] }>(`/rest/api/3/issue/${enc(key)}/comment?orderBy=-created&maxResults=${maxResults}`, signal);
  return (r.comments ?? []).map(toComment);
}

async function getTransitions(client: AtlassianClient, key: string, signal?: AbortSignal): Promise<JiraTransition[]> {
  const r = await client.getJson<{ transitions?: { id?: unknown; name?: unknown; to?: { name?: unknown } }[] }>(`/rest/api/3/issue/${enc(key)}/transitions`, signal);
  return (r.transitions ?? []).map((t) => ({
    id: String(t.id ?? ""),
    name: typeof t.name === "string" ? t.name : "",
    toStatus: typeof t.to?.name === "string" ? t.to.name : "",
  }));
}

/** GET the issue plus newest comments (default 10) and transitions; ADF description/comments converted to text. */
export async function getIssue(client: AtlassianClient, key: string, opts?: { maxComments?: number }, signal?: AbortSignal): Promise<JiraIssue> {
  const k = normalizeJiraKey(key);
  const f = "summary,description,status,issuetype,assignee,reporter,parent,labels";
  const raw = await client.getJson<Record<string, unknown>>(`/rest/api/3/issue/${enc(k)}?fields=${f}`, signal);
  const fields = (raw["fields"] ?? {}) as Record<string, unknown>;
  const comments = await getComments(client, k, opts?.maxComments ?? 10, signal);
  const transitions = await getTransitions(client, k, signal);
  return mapIssue(k, fields, { baseUrl: client.baseUrl, comments, transitions });
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function issueType(fields: Record<string, unknown>): string {
  const it = fields["issuetype"];
  return (it && typeof it === "object" ? str((it as Record<string, unknown>)["name"]) : undefined) ?? "";
}

function issueLabels(fields: Record<string, unknown>): string[] {
  return Array.isArray(fields["labels"]) ? (fields["labels"] as unknown[]).map(String) : [];
}

function mapIssue(k: string, fields: Record<string, unknown>, extra: { baseUrl: string; comments: JiraComment[]; transitions: JiraTransition[] }): JiraIssue {
  const status = (fields["status"] ?? {}) as Record<string, unknown>;
  const cat = (status["statusCategory"] ?? {}) as Record<string, unknown>;
  const parent = (fields["parent"] ?? null) as Record<string, unknown> | null;
  return {
    key: k,
    summary: str(fields["summary"]) ?? "",
    description: adfToText(fields["description"] ?? null),
    status: str(status["name"]) ?? "",
    statusCategory: str(cat["key"]) ?? "",
    type: issueType(fields),
    assignee: displayName(fields["assignee"]),
    reporter: displayName(fields["reporter"]),
    parentKey: parent ? str(parent["key"]) : undefined,
    labels: issueLabels(fields),
    url: `https://${extra.baseUrl.replace("https://", "")}/browse/${k}`,
    comments: extra.comments,
    transitions: extra.transitions,
  };
}

/** POST /rest/api/3/search/jql (old GET /search is 410 Gone); `next` = nextPageToken, absent when isLast. */
export async function searchIssues(
  client: AtlassianClient, jql: string, opts?: { maxResults?: number; nextPageToken?: string }, signal?: AbortSignal,
): Promise<Page<JiraSearchRow>> {
  const max = Math.min(opts?.maxResults ?? 20, 50);
  const body: Record<string, unknown> = { jql, maxResults: max, fields: ["summary", "status", "assignee"] };
  if (opts?.nextPageToken) body["nextPageToken"] = opts.nextPageToken;
  const r = await client.postJson<{ issues?: { key?: unknown; fields?: Record<string, unknown> }[]; nextPageToken?: unknown; isLast?: boolean }>(
    "/rest/api/3/search/jql", body, { signal, idempotent: true },
  );
  const results = (r.issues ?? []).map((i) => {
    const fields = i.fields ?? {};
    const status = (fields["status"] ?? {}) as Record<string, unknown>;
    return {
      key: String(i.key ?? ""),
      summary: typeof fields["summary"] === "string" ? fields["summary"] : "",
      status: typeof status["name"] === "string" ? status["name"] : "",
      assignee: displayName(fields["assignee"]),
      url: `https://${client.baseUrl.replace("https://", "")}/browse/${String(i.key ?? "")}`,
    } satisfies JiraSearchRow;
  });
  return r.isLast === true ? { results } : { results, next: String(r.nextPageToken ?? "") };
}

export { getComments, getTransitions };

/** POST an ADF comment; returns { id }. */
export async function addComment(client: AtlassianClient, key: string, text: string, signal?: AbortSignal): Promise<{ id: string }> {
  const k = normalizeJiraKey(key);
  const r = await client.postJson<{ id?: unknown }>(`/rest/api/3/issue/${enc(k)}/comment`, { body: textToAdf(text) }, { signal });
  return { id: String(r.id ?? "") };
}

/** One creatable issue type with the fields the create endpoint declares `required` for it. */
export interface JiraCreateMetaType { name: string; requiredFields: string[] }

/** Result of GET /rest/api/3/issue/createmeta/{project}?expand=projects.issuetypes.fields — the create preflight (M7, ASD-8). */
export interface JiraProjectMeta {
  key: string;
  /** Issue types available for create on this project (in server order), each with its required create fields. */
  issueTypes: JiraCreateMetaType[];
}

function requiredFieldNames(fields: Record<string, Array<Record<string, unknown>>>): string[] {
  return Object.values(fields).flat().filter((f) => f?.required === true).map((f) => String(f?.name ?? ""));
}

/** GET the create schema for a project. A 404 (project absent or no create permission) surfaces as NotFound. */
export async function getProjectMeta(client: AtlassianClient, projectKey: string, signal?: AbortSignal): Promise<JiraProjectMeta> {
  const k = projectKey.trim().toUpperCase();
  const raw = await client.getJson<Record<string, unknown>>(`/rest/api/3/issue/createmeta/${enc(k)}?expand=projects.issuetypes.fields`, signal);
  const projects = raw["projects"] as Array<Record<string, unknown>> | undefined;
  const itList = (projects?.[0]?.["issueTypes"] as Array<Record<string, unknown>> | undefined) ?? [];
  const types = itList.filter((t) => t["id"] !== null);
  return {
    key: k,
    issueTypes: types.map((t) => ({ name: String(t["name"] ?? ""), requiredFields: requiredFieldNames((t["fields"] ?? {}) as Record<string, Array<Record<string, unknown>>>) })),
  };
}

export interface CreateIssueReq {
  project: string;
  summary: string;
  /** Markdown subset (adf-md) converted to an ADF body; omitted when not provided. */
  description?: string;
  /** Issue-type name, e.g. "Story". */
  issuetype?: string;
  assignee?: string;
}

export interface ResolvedCreateIssueType {
  /** The server-spelled creatable issue-type name to POST. */
  issuetype: string;
  /** Fields the create endpoint declares `required` for the chosen type (e.g. "summary"). */
  requiredFields: string[];
}

/** Fields the `jira_create_issue` tool can supply: summary always; description and assignee when provided. */
export const CREATE_TOOL_SUPPLIED_FIELDS = ["summary", "description", "assignee"];

/** Preflight (M7, fail-fast ASD-8): fetch the project's create schema and fix the issue type before the POST.
 *  A valid server-declared name is kept as server-spelled; an absent one defaults to "Story" when creatable
 *  — createmeta exposes no project-level default type, so a project without Story falls back to its first
 *  creatable type (documented interpretation of the ticket AC). An invalid name throws an actionable error
 *  listing the valid types (no POST happens for that). */
export async function resolvedCreateIssueType(client: AtlassianClient, projectKey: string, issuetype: string | undefined, signal?: AbortSignal): Promise<ResolvedCreateIssueType> {
  const meta = await getProjectMeta(client, projectKey, signal);
  if (!meta.issueTypes.length) {
    throw new AtlassianError("Upstream", `project ${meta.key} exposes no creatable issue types; check the project key before retrying`, { status: 404 });
  }
  const find = (n: string) => meta.issueTypes.find((t) => t.name.toLowerCase() === n.toLowerCase());
  const wanted = issuetype?.trim();
  const chosen = wanted ? find(wanted) : (find("Story") ?? meta.issueTypes[0]!);
  if (!chosen) {
    throw new AtlassianError("Upstream", `issuetype '${wanted}' is not available for project ${meta.key}. Valid types: ${meta.issueTypes.map((t) => t.name).join(", ")}.`, { status: 400 });
  }
  return { issuetype: chosen.name, requiredFields: chosen.requiredFields };
}

/** Fail-fast before the POST: required create fields the tool cannot supply (ASD-8) — e.g. a project that
 *  requires a customfield or component. Returns the unfillable field names (empty when the type is creatable). */
export function unfillableRequiredFields(required: string[]): string[] {
  return required.filter((f) => f.trim() !== "" && !CREATE_TOOL_SUPPLIED_FIELDS.some((s) => s.toLowerCase() === f.trim().toLowerCase()));
}

export async function createIssue(client: AtlassianClient, req: CreateIssueReq, signal?: AbortSignal): Promise<{ id: string; key: string; url: string }> {
  const fields: Record<string, unknown> = {
    project: { key: req.project.trim() },
    summary: req.summary,
  };
  if (req.description !== undefined && req.description.trim() !== "") fields["description"] = markdownToAdf(req.description);
  if (req.issuetype !== undefined && req.issuetype.trim() !== "") fields["issuetype"] = { name: req.issuetype.trim() };
  if (req.assignee !== undefined && req.assignee.trim() !== "") fields["assignee"] = { name: req.assignee.trim() };
  const r = await client.postJson<{ id?: unknown; key?: unknown }>(
    "/rest/api/3/issue", { fields }, { signal },
  );
  const key = String(r.key ?? "");
  return { id: String(r.id ?? ""), key, url: key ? `${client.baseUrl}/browse/${key}` : "" };
}

export interface IssueDescription { key: string; /** ADF converted to text ("" when unset/empty). */ description: string; /** True when the description is unset or whitespace-only. */ empty: boolean }

/** GET /rest/api/3/issue/{key}?fields=description,descriptionHTML → text + emptiness flag (the edit guard). */
export async function getIssueDescription(client: AtlassianClient, key: string, signal?: AbortSignal): Promise<IssueDescription> {
  const k = normalizeJiraKey(key);
  const raw = await client.getJson<Record<string, unknown>>(`/rest/api/3/issue/${enc(k)}?fields=description,descriptionHTML`, signal);
  const fields = (raw["fields"] ?? {}) as Record<string, unknown>;
  const description = adfToText(fields["description"] ?? null);
  return { key: k, description, empty: description.trim() === "" };
}

/** PUT /rest/api/3/issue/{key}?fields=description with an ADF body (replace semantics). A write: never retried (D12). */
export async function updateIssueDescription(client: AtlassianClient, key: string, markdown: string, signal?: AbortSignal): Promise<void> {
  const k = normalizeJiraKey(key);
  await client.putJson(`/rest/api/3/issue/${enc(k)}?fields=description`, { fields: { description: markdownToAdf(markdown) } }, { signal });
}

/** GET /rest/api/3/issue/{key}?fields=status → the current status name ("" when unset). */
export async function getIssueStatus(client: AtlassianClient, key: string, signal?: AbortSignal): Promise<string> {
  const k = normalizeJiraKey(key);
  const raw = await client.getJson<Record<string, unknown>>(`/rest/api/3/issue/${enc(k)}?fields=status`, signal);
  const status = ((raw["fields"] ?? {}) as Record<string, unknown>)["status"] as Record<string, unknown>;
  return str(status["name"]) ?? "";
}

/** GET /rest/api/3/issue/{key}?fields=summary → the current summary ("" when unset). */
export async function getIssueSummary(client: AtlassianClient, key: string, signal?: AbortSignal): Promise<string> {
  const k = normalizeJiraKey(key);
  const raw = await client.getJson<Record<string, unknown>>(`/rest/api/3/issue/${enc(k)}?fields=summary`, signal);
  const fields = (raw["fields"] ?? {}) as Record<string, unknown>;
  return str(fields["summary"]) ?? "";
}

/** PUT /rest/api/3/issue/{key}?fields=summary with a plain-string body (replace semantics). A write: never retried (D12).
 *  Shape follows the documented Jira REST v3 API and the description pattern (updateIssueDescription below);
 *  live verification pending (modules/atlassian/README.md). A wrong shape surfaces as a server 400 via formatAtlassianError. */
export async function updateIssueSummary(client: AtlassianClient, key: string, summary: string, signal?: AbortSignal): Promise<void> {
  const k = normalizeJiraKey(key);
  await client.putJson(`/rest/api/3/issue/${enc(k)}?fields=summary`, { fields: { summary } }, { signal });
}

/** POST a transition; void (invalid id → server 400). */
export async function transitionIssue(client: AtlassianClient, key: string, transitionId: string, signal?: AbortSignal): Promise<void> {
  const k = normalizeJiraKey(key);
  await client.postJson(`/rest/api/3/issue/${enc(k)}/transitions`, { transition: { id: transitionId } }, { signal });
}

/** Guard used by tools: refuse an empty JQL before any network call. */
export function requireJql(jql: string): string {
  const j = jql.trim();
  if (!j) throw new AtlassianError("InvalidSite", "jql must not be empty");
  return j;
}
