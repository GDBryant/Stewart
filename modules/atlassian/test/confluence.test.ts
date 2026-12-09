// M5: Confluence adapters against M0/M5 fixtures via a routing fake Fetcher.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { streamOf, type Fetcher } from "@stewart/kernel";
import { AtlassianClient, getPage, listChildren, searchPages } from "../src/api.js";

const SITE = "https://example.atlassian.net";
const fx = (n: string) => readFileSync(resolve(import.meta.dirname, `fixtures/${n}`), "utf8");

function route(routes: Record<string, string>, calls: { url: string }[] = []): Fetcher {
  return async (url) => {
    calls.push({ url });
    const key = routes[url];
    if (key === undefined) throw new Error(`no route for ${url}`);
    if (key === "__404__") return { status: 404, headers: {}, body: streamOf([fx("confluence-error-404.json")]) };
    return { status: 200, headers: {}, body: streamOf([key]) };
  };
}

const client = (f: Fetcher) => new AtlassianClient({ fetch: f, siteRef: "example.atlassian.net", auth: () => "Basic eA==" });

describe("listChildren (D13: direct-children, not the deprecated /children)", () => {
  const url = `${SITE}/wiki/api/v2/pages/753958916/direct-children?limit=50`;

  it("keeps page entries and constructs the viewpage URL (entries carry no links)", async () => {
    const calls: { url: string }[] = [];
    const c = client(route({ [url]: fx("confluence-children.json") }, calls));
    const kids = await listChildren(c, "753958916");
    expect(kids).toHaveLength(3);
    expect(kids[0]).toEqual({
      id: "163901",
      title: "Meeting notes",
      url: "https://example.atlassian.net/wiki/pages/viewpage.action?pageId=163901",
    });
    expect(calls[0].url).toBe(url);
  });

  it("drops non-page entries", async () => {
    const url2 = `${SITE}/wiki/api/v2/pages/x/direct-children?limit=50`;
    const c = client(route({ [url2]: JSON.stringify({ results: [{ id: "1", title: "a", type: "page" }, { id: "2", title: "b", type: "attachment" }] }) }));
    expect(await listChildren(c, "x")).toHaveLength(1);
  });

  it("an empty result set is an empty list", async () => {
    const url3 = `${SITE}/wiki/api/v2/pages/163901/direct-children?limit=50`;
    const c = client(route({ [url3]: JSON.stringify({ results: [] }) }));
    expect(await listChildren(c, "163901")).toEqual([]);
  });
});

describe("getPage (v1 content endpoint — the v2 pages GET omits `space` and, for some pages, `body.storage`)", () => {
  const url = `${SITE}/wiki/rest/api/content/998408194?expand=space,version,body.storage`;

  it("converts storage XHTML to text, surfaces spaceKey/version and constructs the webui URL", async () => {
    const c = client(route({ [url]: fx("confluence-page-v1.json") }));
    const p = await getPage(c, "998408194");
    expect(p.id).toBe("998408194");
    expect(p.title).toBe("Aurora Delivery Report for Week Ending 23 October 2026");
    expect(p.spaceKey).toBe("BO");
    expect(p.version).toBe(6);
    expect(p.url).toBe(`${SITE}/wiki/spaces/BO/pages/998408194/Aurora+Delivery+Report+for+Week+Ending+23+October+2026`);
    expect(p.body).toContain("**Reporting Period:** Week Ending 23 October 2026");
    expect(p.body).toContain("## 1. Executive Summary");
    expect(p.body).toContain("[image: Screenshot 2026-10-23 133547.png]");
    // storage markup does not leak into the output
    expect(p.body).not.toContain("local-id");
    expect(p.body).not.toContain("ac:image");
  });

  it("a missing body.storage maps to body null (do not guess)", async () => {
    const url1 = `${SITE}/wiki/rest/api/content/1?expand=space,version,body.storage`;
    const c = client(route({ [url1]: JSON.stringify({ id: "1", title: "T", body: {}, space: { key: "BO" }, _links: { webui: "/wiki/x" } }) }));
    const p = await getPage(c, "1");
    expect(p.body).toBeNull();
    expect(p.spaceKey).toBe("BO");
  });
});

describe("searchPages (v1 CQL)", () => {
  const url = (max: number) => `${SITE}/wiki/rest/api/search?cql=${encodeURIComponent("type = page")}&limit=${max}`;

  it("keeps page results, surfaces totalSize, and constructs webui URLs", async () => {
    const c = client(route({ [url(3)]: fx("confluence-cql-search.json") }));
    const r = await searchPages(c, "type = page", { maxResults: 3 });
    expect(r.results).toHaveLength(2);
    expect(r.results[0].title).toBe("Aurora Delivery Report for Week Ending 23 October 2026");
    expect(r.results[0].url).toContain(`${SITE}/wiki/spaces/BO/pages/998408194/`);
    expect(r.totalSize).toBe(1392);
    expect(r.next).toBe("3");
  });

  it("clamps maxResults to 25", async () => {
    const calls: { url: string }[] = [];
    const c = client(route({ [url(25)]: JSON.stringify({ results: [] }) }, calls));
    await searchPages(c, "type = page", { maxResults: 999 });
    expect(calls[0].url).toBe(url(25));
  });

  it("refuses an empty CQL before any network call", async () => {
    const calls: { url: string }[] = [];
    const c = client(route({}, calls));
    await expect(searchPages(c, "  ")).rejects.toThrow(/cql/);
    expect(calls).toHaveLength(0);
  });
});
