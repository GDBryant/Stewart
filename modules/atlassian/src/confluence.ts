// Confluence Cloud adapters. Endpoints verified live in M0; children endpoint verified live in M5 (D13).
import type { AtlassianClient } from "./client.js";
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
  const site = client.baseUrl.replace("https://", "");
  return (r.results ?? [])
    .filter((c) => c.type === "page")
    .map((c) => ({
      id: String(c.id ?? ""),
      title: str(c.title) ?? "",
      url: `https://${site}/wiki/pages/viewpage.action?pageId=${String(c.id ?? "")}`,
    }));
}

/** GET /wiki/api/v2/pages/{id}?expand=body.storage — storage XHTML converted to text; `body` null when hidden. */
export async function getPage(client: AtlassianClient, pageId: string, signal?: AbortSignal): Promise<ConfluencePage> {
  const r = await client.getJson<Record<string, unknown>>(`/wiki/api/v2/pages/${enc(pageId)}?expand=body.storage`, signal);
  const body = (r["body"] ?? {}) as Record<string, unknown>;
  const storage = (body["storage"] ?? {}) as Record<string, unknown>;
  const links = (r["_links"] ?? {}) as Record<string, unknown>;
  const webui = str(links["webui"]);
  const title = str(r["title"]) ?? "";
  const space = (r["spaceKey"] ?? r["space"] ?? {}) as Record<string, unknown>;
  return {
    id: String(r["id"] ?? ""),
    title,
    spaceKey: str(space["key"]),
    body: typeof storage["value"] === "string" ? storageToText(storage["value"]) : null,
    url: `https://${client.baseUrl.replace("https://", "")}/wiki${webui ?? ""}`,
  };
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
  const site = client.baseUrl.replace("https://", "");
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
        url: `https://${site}/wiki${str(links["webui"]) ?? ""}`,
      } satisfies ConfluenceSearchRow;
    });
  const total = typeof r["totalSize"] === "number" ? (r["totalSize"] as number) : undefined;
  const hasMore = !!((r["_links"] as Record<string, unknown> | undefined)?.["next"]);
  // The opaque continuation is the next `start` offset (M0: v1 CQL cursor links are not followed by the client).
  return hasMore ? { results, next: String((opts?.start ?? 0) + max), totalSize: total } : { results, totalSize: total };
}
