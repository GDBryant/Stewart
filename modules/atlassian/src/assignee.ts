// Assignee lookup for jira_create_issue. Jira Cloud v3 accepts only `{ accountId }` for assignee (a
// `{ name }` is rejected), so a display name / email is resolved via the project's assignable-user search.
import type { AtlassianClient } from "./client.js";
import { AtlassianError } from "./types.js";

const ACCOUNT_ID_RE = /^(?:[0-9a-f]{24}|\d+:[0-9a-f-]{36})$/i;

interface UserRow { accountId: string; displayName: string }

/** Resolve a display name, email or accountId to an accountId. Throws (no guess) on zero or several matches. */
export async function resolveAssigneeId(client: AtlassianClient, project: string, who: string, signal?: AbortSignal): Promise<string> {
  const q = who.trim();
  if (ACCOUNT_ID_RE.test(q)) return q;
  const raw = await client.getJson<Array<Record<string, unknown>>>(
    `/rest/api/3/user/assignable/search?project=${encodeURIComponent(project.trim().toUpperCase())}&query=${encodeURIComponent(q)}&maxResults=10`, signal);
  const users: UserRow[] = (Array.isArray(raw) ? raw : [])
    .filter((u) => u["accountType"] === "atlassian" && u["active"] !== false && u["accountId"])
    .map((u) => ({ accountId: String(u["accountId"]), displayName: String(u["displayName"] ?? "") }));
  const exact = users.filter((u) => u.displayName.toLowerCase() === q.toLowerCase());
  const hits = exact.length ? exact : users;
  if (hits.length === 1) return hits[0]!.accountId;
  const why = hits.length ? `matches several users (${hits.map((u) => u.displayName).join(", ")}); use the full name or an accountId` : "matches no assignable user";
  throw new AtlassianError("Upstream", `assignee '${q}' ${why} in project ${project}.`, { status: 400 });
}
