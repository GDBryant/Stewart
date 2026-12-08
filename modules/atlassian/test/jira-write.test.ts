// ASD-3 Jira write adapters: createIssue, getIssueDescription, updateIssueDescription.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { streamOf, type Fetcher } from "@stewart/kernel";
import {
  AtlassianClient,
  createIssue,
  getIssueDescription,
  markdownToAdf,
  updateIssueDescription,
} from "../src/api.js";

const SITE = "https://example.atlassian.net";
const fx = (n: string) => readFileSync(resolve(import.meta.dirname, `fixtures/${n}`), "utf8");

function route(routes: Record<string, string>, calls: { url: string; body?: string; method?: string }[] = []): Fetcher {
  return async (url, init) => {
    calls.push({ url, body: init.body, method: init.method });
    const r = routes[url];
    if (r === undefined) throw new Error(`no route for ${url}`);
    return { status: 200, headers: {}, body: streamOf([r]) };
  };
}

function client(fetch: Fetcher): AtlassianClient {
  return new AtlassianClient({ fetch, siteRef: "example.atlassian.net", auth: () => "Basic eA==" });
}

describe("createIssue", () => {
  it("POSTs fields and returns id, key and browse URL (201)", async () => {
    const calls: { url: string; body?: string; method?: string }[] = [];
    const c = client(route({ [`${SITE}/rest/api/3/issue`]: fx("jira-issue-create-201.json") }, calls));
    const r = await createIssue(c, {
      project: "ASD",
      summary: "A new ticket",
      description: "# Title\n\n**bold**",
      issuetype: "Story",
      assigneeId: "712020:cd54ab6b-753a-42b4-9cc4-07983dda13ef",
    });
    expect(r).toEqual({ id: "62113", key: "ASD-12", url: `${SITE}/browse/ASD-12` });
    expect(calls[0]!.method).toBe("POST");
    const sent = JSON.parse(calls[0]!.body!) as { fields: Record<string, unknown> };
    expect(sent.fields).toEqual({
      project: { key: "ASD" },
      summary: "A new ticket",
      description: markdownToAdf("# Title\n\n**bold**"),
      issuetype: { name: "Story" },
      assignee: { accountId: "712020:cd54ab6b-753a-42b4-9cc4-07983dda13ef" },
    });
  });

  it("omits description/assignee when not provided but always sends issuetype", async () => {
    const calls: { url: string; body?: string }[] = [];
    const c = client(route({ [`${SITE}/rest/api/3/issue`]: fx("jira-issue-create-201.json") }, calls));
    await createIssue(c, { project: "ASD", summary: "Minimal", issuetype: "Story" });
    const sent = JSON.parse(calls[0]!.body!) as { fields: Record<string, unknown> };
    expect(sent.fields).toEqual({ project: { key: "ASD" }, summary: "Minimal", issuetype: { name: "Story" } });
  });

  it("treats a whitespace-only description as absent", async () => {
    const calls: { url: string; body?: string }[] = [];
    const c = client(route({ [`${SITE}/rest/api/3/issue`]: fx("jira-issue-create-201.json") }, calls));
    await createIssue(c, { project: "ASD", summary: "S", issuetype: "Story", description: "   " });
    const sent = JSON.parse(calls[0]!.body!) as { fields: Record<string, unknown> };
    expect(sent.fields).not.toHaveProperty("description");
  });

  it("surfaces the 400 detail when the project is missing", async () => {
    const fetch: Fetcher = async () => ({ status: 400, headers: {}, body: streamOf([fx("jira-error-create-missing-project.json")]) });
    const e = await createIssue(client(fetch), { project: "", summary: "S", issuetype: "Story" }).catch((x) => x);
    expect(e.code).toBe("Upstream");
    expect(e.message).toContain("required fields are not set");
  });
});

describe("getIssueDescription", () => {
  it("returns the ADF description as text with empty=false", async () => {
    const c = client(route({
      [`${SITE}/rest/api/3/issue/ASD-12?fields=description,descriptionHTML`]: fx("jira-description-set.json"),
    }));
    await expect(getIssueDescription(c, "asd-12")).resolves.toEqual({
      key: "ASD-12", description: "Existing description body.", empty: false,
    });
  });

  it("flags a null description as empty", async () => {
    const c = client(route({
      [`${SITE}/rest/api/3/issue/ASD-12?fields=description,descriptionHTML`]: fx("jira-description-empty.json"),
    }));
    await expect(getIssueDescription(c, "ASD-12")).resolves.toEqual({ key: "ASD-12", description: "", empty: true });
  });

  it("maps a 404 issue to NotFound", async () => {
    const fetch: Fetcher = async (url) => {
      if (url.endsWith("NOPE-1?fields=description,descriptionHTML")) {
        return { status: 404, headers: {}, body: streamOf([fx("jira-error-404.json")]) };
      }
      throw new Error(`unexpected ${url}`);
    };
    await expect(getIssueDescription(client(fetch), "NOPE-1")).rejects.toMatchObject({ code: "NotFound" });
  });

  it("refuses an invalid key before any request", async () => {
    const calls: { url: string }[] = [];
    const c = client(route({}, calls));
    await expect(getIssueDescription(c, "not a key")).rejects.toMatchObject({ code: "InvalidSite" });
    expect(calls).toHaveLength(0);
  });
});

describe("updateIssueDescription", () => {
  it("PUTs the markdown as an ADF body (204)", async () => {
    const calls: { url: string; body?: string; method?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, body: init.body, method: init.method });
      return { status: 204, headers: {}, body: null };
    };
    const c = client(fetch);
    await updateIssueDescription(c, "asd-12", "## New\n\n- one");
    expect(calls[0]!.method).toBe("PUT");
    const sent = JSON.parse(calls[0]!.body!) as { fields: Record<string, unknown> };
    expect(sent.fields).toEqual({ description: markdownToAdf("## New\n\n- one") });
  });

  it("never retries a PUT on 5xx (D12)", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async () => { calls.push({ url: "" }); return { status: 503, headers: {}, body: streamOf([]) }; };
    await expect(updateIssueDescription(client(fetch), "ASD-12", "x")).rejects.toMatchObject({ code: "Upstream" });
    expect(calls).toHaveLength(1);
  });
});
