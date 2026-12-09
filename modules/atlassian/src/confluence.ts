// Confluence Cloud adapters. Endpoints verified live in M0; children endpoint verified live in M5 (D13).
import { siteUrl, type AtlassianClient } from "./client.js";
import { storageToText } from "./storage.js";
import { AtlassianError, type ConfluenceChild, type ConfluencePage, type ConfluenceSearchRow, type Page } from "./types.js";

const enc = encodeURIComponent;

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/** GET /wiki/api/v2/pages/{id}/direct-children (D13: not the deprecated /children); entries carry no links. */
export async function listChildren(client: AtlassianClient, pageId: string, signal?: AbortSignal): Promise<ConfluenceChild[]> {
  const r = await client.getJson<{ results?: { id?: unknown; title?: unknown; type?: unknown }[] }>(
    `/wiki/api/v2/pages/${enc(pageId)}/direct-children?limit=50`, signal,
  );
  return (r.results ?? [])
    .filter((c) => c.type === "page")
    .map((c) => ({
      id: String(c.id ?? ""),
      title: str(c.title) ?? "",
      url: siteUrl(client.baseUrl, `/wiki/pages/viewpage.action?pageId=${String(c.id ?? "")}`),
    }));
}

/** Space key from the v2 GET response: `space.key` object form or a bare `spaceKey` string. */
function spaceKeyOf(r: Record<string, unknown>): string {
  const space = r["space"] ?? r["spaceKey"];
  const key = typeof space === "string" ? space : (space && typeof space === "object" ? str((space as Record<string, unknown>)["key"]) : undefined);
  if (!key) throw new AtlassianError("Upstream", "could not determine the page's space key");
  return key;
}

export interface PageWriteState { previousVersion: number; spaceKey: string; previousBodyWasEmpty: boolean }

/** Everything a PUT needs: the GET-derived state plus the new title + storage body. */
export type PageWrite = PageWriteState & { title: string; storage: string };

/** version.number + whether the existing body is empty. Only a present-but-blank storage value counts as an
 *  empty page. A missing value is treated as unknown (NOT empty, so no confirmation prompt); v1 with
 *  expand=body.storage always returns it (live 2026-12-07), so this is defensive only. */
function pageWriteState(r: Record<string, unknown>): { previousVersion: number; previousBodyWasEmpty: boolean } {
  const version = (r["version"] ?? {}) as Record<string, unknown>;
  const previousVersion = typeof version["number"] === "number" ? (version["number"] as number) : 0;
  const body = (r["body"] ?? {}) as Record<string, unknown>;
  const storage = (body["storage"] ?? {}) as Record<string, unknown>;
  const value = storage["value"];
  const previousBodyWasEmpty = typeof value === "string" && value.trim() === "";
  return { previousVersion, previousBodyWasEmpty };
}

/** GET the preconditions for a page update (v1 content endpoint — the v2 pages GET carries only a numeric
 *  `spaceId`, never a space key, so the write path always threw "could not determine the space key"):
 *  version.number, space.key, existing-body emptiness. */
export async function getPageWriteState(client: AtlassianClient, pageId: string, signal?: AbortSignal): Promise<PageWriteState> {
  const r = await client.getJson<Record<string, unknown>>(`/wiki/rest/api/content/${enc(pageId)}?expand=space,version,body.storage`, signal);
  return { ...pageWriteState(r), spaceKey: spaceKeyOf(r) };
}

/** PUT update of a page (replace semantics: body.storage.value is the NEW full body).
 *  PUTs with status:"current" and version.number+1 (409 = page modified under us — no retry, D12). */
export async function putPage(client: AtlassianClient, pageId: string, w: PageWrite, signal?: AbortSignal): Promise<{ version: number }> {
  const put = await client.putJson<{ version?: { number?: unknown } }>(`/wiki/api/v2/pages/${enc(pageId)}`, {
    id: pageId, // live-verified 2026-12-07: the v2 update 400s with "id: must not be null" without it
    status: "current",
    title: w.title,
    version: { number: w.previousVersion + 1 },
    body: { storage: { value: w.storage, representation: "storage" } },
    space: { key: w.spaceKey },
  }, { signal });
  return { version: typeof put?.version?.number === "number" ? put.version.number : w.previousVersion + 1 };
}

/** `body.storage.value` → converted text, or `null` when absent (do not guess). */
function pageBodyText(body: Record<string, unknown>): string | null {
  const value = ((body["storage"] ?? {}) as Record<string, unknown>)["value"];
  return typeof value === "string" ? storageToText(value) : null;
}

/** v1 content response → ConfluencePage (private: the single-entry api.ts rule keeps mapping inside the adapter). */
function mapPage(r: Record<string, unknown>, baseUrl: string): ConfluencePage {
  const links = (r["_links"] ?? {}) as Record<string, unknown>;
  const space = (r["space"] ?? {}) as Record<string, unknown>;
  const version = (r["version"] ?? {}) as Record<string, unknown>;
  return {
    id: String(r["id"] ?? ""),
    title: str(r["title"]) ?? "",
    spaceKey: str(space["key"]),
    body: pageBodyText((r["body"] ?? {}) as Record<string, unknown>),
    version: typeof version["number"] === "number" ? (version["number"] as number) : undefined,
    url: siteUrl(baseUrl, `/wiki${str(links["webui"]) ?? ""}`),
  };
}

/** GET /wiki/rest/api/content/{id}?expand=space,version,body.storage (v1). Reads use v1 because the v2 pages GET
 *  omits `space` and, for some pages, `body.storage` (verified live 2026-12-07); v1 carries both. Body is the
 *  storage XHTML converted to text, or `null` when absent (do not guess). */
export async function getPage(client: AtlassianClient, pageId: string, signal?: AbortSignal): Promise<ConfluencePage> {
  const r = await client.getJson<Record<string, unknown>>(`/wiki/rest/api/content/${enc(pageId)}?expand=space,version,body.storage`, signal);
  return mapPage(r, client.baseUrl);
}

/** GET /wiki/rest/api/search (v1 CQL); keeps `content.type === "page"`, surfaces `totalSize`. */
export async function searchPages(
  client: AtlassianClient, cql: string, opts?: { maxResults?: number; start?: number }, signal?: AbortSignal,
): Promise<Page<ConfluenceSearchRow> & { totalSize?: number }> {
  const c = cql.trim();
  if (!c) throw new AtlassianError("InvalidSite", "cql must not be empty");
  const max = Math.min(opts?.maxResults ?? 15, 25);
  const q = `/wiki/rest/api/search?cql=${enc(c)}&limit=${max}${opts?.start ? `&start=${opts.start}` : ""}`;
  const r = await client.getJson<Record<string, unknown>>(q, signal);
  const raw = (r["results"] ?? []) as Record<string, unknown>[];
  const results = raw
    .map((row) => (row["content"] ?? {}) as Record<string, unknown>)
    .filter((c) => c["type"] === "page")
    .map((c) => {
      const links = (c["_links"] ?? {}) as Record<string, unknown>;
      const space = (c["space"] ?? {}) as Record<string, unknown>;
      return {
        id: String(c["id"] ?? ""),
        title: str(c["title"]) ?? "",
        spaceKey: str(space["key"]),
        url: siteUrl(client.baseUrl, `/wiki${str(links["webui"]) ?? ""}`),
      } satisfies ConfluenceSearchRow;
    });
  const total = typeof r["totalSize"] === "number" ? (r["totalSize"] as number) : undefined;
  const hasMore = !!((r["_links"] as Record<string, unknown> | undefined)?.["next"]);
  // The opaque continuation is the next `start` offset (M0: v1 CQL cursor links are not followed by the client).
  return hasMore ? { results, next: String((opts?.start ?? 0) + max), totalSize: total } : { results, totalSize: total };
}
