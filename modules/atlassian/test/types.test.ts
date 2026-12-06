// Site validation, Confluence URL parsing and Jira key normalization.
import { describe, expect, it } from "vitest";
import { AtlassianError, isJiraKey, normalizeJiraKey, parseConfluenceUrl, parseSiteRef } from "../src/api.js";

describe("parseSiteRef", () => {
  it("accepts bare host, https URL, and trailing slash", () => {
    expect(parseSiteRef("acme.atlassian.net")).toBe("acme.atlassian.net");
    expect(parseSiteRef("https://acme.atlassian.net")).toBe("acme.atlassian.net");
    expect(parseSiteRef("https://acme.atlassian.net/")).toBe("acme.atlassian.net");
    expect(parseSiteRef("  ACME.atlassian.net  ")).toBe("acme.atlassian.net");
    expect(parseSiteRef("a.atlassian.net")).toBe("a.atlassian.net");
    expect(parseSiteRef("acme-c1.atlassian.net")).toBe("acme-c1.atlassian.net");
  });

  it("rejects non-https, ports, userinfo, paths, queries and hashes", () => {
    for (const bad of [
      "http://acme.atlassian.net",
      "https://acme.atlassian.net:8443",
      "https://user:pass@acme.atlassian.net",
      "https://acme.atlassian.net/wiki",
      "https://acme.atlassian.net/?x=1",
      "https://acme.atlassian.net#frag",
      "https://acme.atlassian.net.evil.com",
      "https://sub.acme.atlassian.net",
      "https://not-atlassian.example.com",
      "https://.atlassian.net",
      "https://-acme.atlassian.net",
      "https://acme-.atlassian.net",
      "not a url at all with spaces",
      "https://",
    ]) {
      expect(() => parseSiteRef(bad), bad).toThrow(AtlassianError);
    }
  });

  it("rejects names longer than 63 chars", () => {
    const long = "a".repeat(64);
    expect(() => parseSiteRef(`${long}.atlassian.net`)).toThrow(AtlassianError);
  });
});

describe("parseConfluenceUrl", () => {
  it("parses spaces pages URLs with and without a slug", () => {
    expect(parseConfluenceUrl("https://acme.atlassian.net/wiki/spaces/OPS/pages/12345")).toEqual({ siteRef: "acme.atlassian.net", pageId: "12345" });
    expect(parseConfluenceUrl("https://acme.atlassian.net/wiki/spaces/OPS/pages/12345/my-slug")).toEqual({ siteRef: "acme.atlassian.net", pageId: "12345" });
  });

  it("parses viewpage.action URLs", () => {
    expect(parseConfluenceUrl("https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=777")).toEqual({ siteRef: "acme.atlassian.net", pageId: "777" });
  });

  it("rejects tiny links, home pages, wrong hosts, non-numeric ids", () => {
    for (const bad of [
      "https://acme.atlassian.net/wiki/x/yZaB",
      "https://acme.atlassian.net/wiki/spaces/OPS",
      "https://acme.atlassian.net/wiki/spaces/OPS/pages/notanumber",
      "https://acme.atlassian.net/wiki/pages/viewpage.action",
      "https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=12a",
      "http://acme.atlassian.net/wiki/spaces/OPS/pages/1",
      "https://evil.example.com/wiki/spaces/OPS/pages/1",
      "not a url",
    ]) {
      expect(() => parseConfluenceUrl(bad), bad).toThrow(AtlassianError);
    }
  });
});

describe("Jira keys", () => {
  it("accepts valid keys case-insensitively", () => {
    expect(isJiraKey("PROJ-1")).toBe(true);
    expect(isJiraKey("bbo-99")).toBe(true);
    expect(isJiraKey("A_B1-2")).toBe(true);
  });

  it("rejects non-keys", () => {
    for (const bad of ["1PROJ-1", "PROJ-1-2", "PROJ", "UTF-8x", ""]) {
      expect(isJiraKey(bad), bad).toBe(false);
    }
  });

  it("normalizeJiraKey uppercases and refuses invalid", () => {
    expect(normalizeJiraKey("bbo-99")).toBe("BBO-99");
    expect(() => normalizeJiraKey("nope")).toThrow(AtlassianError);
  });
});
