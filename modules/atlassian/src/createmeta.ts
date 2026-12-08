// Create-issue preflight (ASD-8 follow-up): which issue types a project can create, which required fields the
// `jira_create_issue` tool cannot supply, and the always-present `issuetype` choice.
// Endpoints verified live on altron.atlassian.net: GET /rest/api/3/issue/createmeta/{project}/issuetypes
// (paged, `issueTypes[]`) and GET .../issuetypes/{id} (paged, `fields[]` with key/required/hasDefaultValue).
// The legacy GET /rest/api/3/issue/createmeta/{project} route 404s there, so it is not used.
import type { AtlassianClient } from "./client.js";
import { AtlassianError } from "./types.js";

const enc = encodeURIComponent;
const MAX_PAGES = 10;

/** One issue type the project can create (sub-tasks excluded: they need a parent). */
export interface CreatableType { id: string; name: string }

export interface ResolvedCreateIssueType {
  /** The issue-type name to POST — always set. */
  issuetype: string;
  /** Display names of required create fields the tool cannot supply (empty when unknown or none). */
  unfillable: string[];
  /** Where the type came from: the project's own list, or the Story/Bug heuristic when no list was readable. */
  source: "createmeta" | "fallback";
}

/** Field keys the create call supplies itself. */
const SUPPLIED_FIELD_KEYS = ["summary", "description", "assignee", "project", "issuetype"];
const BUG_RE = /\bbugs?\b/i;

/** The type to use when the user named none: Bug if the text mentions "bug" (whole word), else Story. */
export function inferIssueType(text: string): "Bug" | "Story" {
  return BUG_RE.test(text) ? "Bug" : "Story";
}

type Raw = Record<string, unknown>;

/** Collect `listKey` entries across pages of a startAt/maxResults/total endpoint. */
async function pagedList(client: AtlassianClient, path: string, listKey: string, signal?: AbortSignal): Promise<Raw[]> {
  const out: Raw[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await client.getJson<Raw>(`${path}?startAt=${out.length}`, signal);
    const items = Array.isArray(r[listKey]) ? (r[listKey] as Raw[]) : [];
    out.push(...items);
    if (!items.length || out.length >= Number(r["total"] ?? 0)) break;
  }
  return out;
}

/** The project's creatable (non-sub-task) issue types, in server order. Throws on any request failure. */
export async function listCreatableTypes(client: AtlassianClient, projectKey: string, signal?: AbortSignal): Promise<CreatableType[]> {
  const raw = await pagedList(client, `/rest/api/3/issue/createmeta/${enc(projectKey)}/issuetypes`, "issueTypes", signal);
  return raw.filter((t) => t["subtask"] !== true && t["name"]).map((t) => ({ id: String(t["id"] ?? ""), name: String(t["name"]) }));
}

/** Required create fields of one type that the tool neither supplies nor the server defaults (e.g. reporter). */
export async function unfillableFields(client: AtlassianClient, projectKey: string, typeId: string, signal?: AbortSignal): Promise<string[]> {
  const fields = await pagedList(client, `/rest/api/3/issue/createmeta/${enc(projectKey)}/issuetypes/${enc(typeId)}`, "fields", signal);
  return fields
    .filter((f) => f["required"] === true && f["hasDefaultValue"] !== true && !SUPPLIED_FIELD_KEYS.includes(String(f["key"] ?? "").toLowerCase()))
    .map((f) => String(f["name"] ?? f["key"] ?? ""));
}

/** Lookup failures that mean "this project's type list is not readable" (degrade); auth/network errors are not. */
function isUnreadable(e: unknown): boolean {
  return e instanceof AtlassianError && ["NotFound", "NoAccess", "Upstream", "RateLimited"].includes(e.code);
}

/** Pick from the project's list: the named type (case-insensitive), else the inferred one, else Task, else the first. */
function choose(types: CreatableType[], wanted: string, inferred: string): CreatableType | undefined {
  const find = (n: string) => types.find((t) => t.name.toLowerCase() === n.toLowerCase());
  if (wanted) return find(wanted);
  return find(inferred) ?? find("Task") ?? types[0];
}

/** Await `p`, mapping an unreadable-lookup failure to `[]`; any other error propagates. */
async function orEmpty<T>(p: Promise<T[]>): Promise<T[]> {
  try {
    return await p;
  } catch (e) {
    if (isUnreadable(e)) return [];
    throw e;
  }
}

/** Preflight for jira_create_issue. `issuetype` is ALWAYS returned. With a readable type list the choice is
 *  validated against it (an unknown name throws, listing the valid ones); with no readable list (404/403/5xx/empty)
 *  the explicit name is used as given, else Bug when `want.text` mentions "bug", else Story, and the POST proceeds so
 *  the server has the final say. */
export async function resolveCreateIssueType(client: AtlassianClient, projectKey: string, want: { issuetype?: string; text: string }, signal?: AbortSignal): Promise<ResolvedCreateIssueType> {
  const key = projectKey.trim().toUpperCase();
  const wanted = want.issuetype?.trim() ?? "";
  const inferred = inferIssueType(want.text);
  const types = await orEmpty(listCreatableTypes(client, key, signal));
  if (!types.length) return { issuetype: wanted || inferred, unfillable: [], source: "fallback" };
  const chosen = choose(types, wanted, inferred);
  if (!chosen) {
    throw new AtlassianError("Upstream", `issuetype '${wanted}' is not available for project ${key}. Valid types: ${types.map((t) => t.name).join(", ")}.`, { status: 400 });
  }
  return { issuetype: chosen.name, unfillable: await orEmpty(unfillableFields(client, key, chosen.id, signal)), source: "createmeta" };
}
