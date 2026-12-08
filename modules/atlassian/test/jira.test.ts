// Jira adapters against M0 fixtures via a routing fake Fetcher.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { streamOf, type Fetcher, type FetchResponse } from "@stewart/kernel";
import { AtlassianClient, AtlassianError, addComment, getComments, getIssue, getIssueSummary, getTransitions, myself, requireJql, resolvedCreateIssueType, searchIssues, textToAdf, transitionIssue, unfillableRequiredFields, updateIssueSummary } from "../src/api.js";

const SITE = "https://example.atlassian.net";
const fx = (n: string) => readFileSync(resolve(import.meta.dirname, `fixtures/${n}`), "utf8");

function route(routes: Record<string, string>, calls: { url: string; body?: string }[] = []): Fetcher {
  return async (url, init) => {
    calls.push({ url, body: init.body });
    const key = routes[url];
    if (key === undefined) throw new Error(`no route for ${url}`);
    if (key === "__404__") return { status: 404, headers: {}, body: streamOf([fx("jira-error-404.json")]) };
    return { status: 200, headers: {}, body: streamOf([key]) };
  };
}

function client(fetch: Fetcher): AtlassianClient {
  return new AtlassianClient({ fetch, siteRef: "example.atlassian.net", auth: () => "Basic eA==" });
}

describe("myself", () => {
  it("returns accountId and displayName", async () => {
    const c = client(route({ [`${SITE}/rest/api/3/myself`]: fx("myself.json") }));
    await expect(myself(c)).resolves.toMatchObject({ accountId: expect.stringContaining(":") , displayName: "Example User" });
  });
  it("maps missing fields to defaults", async () => {
    const c = client(route({ [`${SITE}/rest/api/3/myself`]: JSON.stringify({}) }));
    await expect(myself(c)).resolves.toEqual({ accountId: "", displayName: "" });
  });
});

describe("getIssue", () => {
  const base = `${SITE}/rest/api/3/issue/BBO-99?fields=summary,description,status,issuetype,assignee,reporter,parent,labels`;
  const routes: Record<string, string> = {
    [base]: fx("jira-issue-bbo99.json"),
    [`${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=10`]: fx("jira-comments-empty.json"),
    [`${SITE}/rest/api/3/issue/BBO-99/transitions`]: fx("jira-transitions-bbo99.json"),
  };

  it("normalizes the key, converts ADF description, joins comments and transitions", async () => {
    const calls: { url: string; body?: string }[] = [];
    const c = client(route(routes, calls));
    const issue = await getIssue(c, "bbo-99");
    expect(issue.key).toBe("BBO-99");
    expect(issue.summary).toBe("Investigating bug on submission of an order to OrderSystem.");
    expect(issue.description).toBe("OrderSystem responds duplicate records found.");
    expect(issue.status).toBe("In Development");
    expect(issue.statusCategory).toBe("indeterminate");
    expect(issue.type).toBe("Story");
    expect(issue.assignee).toBe("Example User");
    expect(issue.reporter).toBe("Example User");
    expect(issue.parentKey).toBeUndefined();
    expect(issue.labels).toEqual([]);
    expect(issue.url).toBe(`${SITE}/browse/BBO-99`);
    expect(issue.comments).toEqual([]);
    expect(issue.transitions).toHaveLength(6);
    expect(issue.transitions[0]).toEqual({ id: "4", name: "Deployment Ready", toStatus: "QA Deployment Ready" });
    expect(calls[0]!.url).toBe(base);
  });

  it("maps sparse fields (null description, no assignee, parent key, no labels)", async () => {
    const sparse = {
      key: "SPL-1",
      fields: {
        summary: "Sparse",
        description: null,
        status: { name: "Done", statusCategory: { key: "done" } },
        issuetype: null,
        parent: { key: "EPI-9" },
        labels: null,
      },
    };
    const routes: Record<string, string> = {
      [`${SITE}/rest/api/3/issue/SPL-1?fields=summary,description,status,issuetype,assignee,reporter,parent,labels`]: JSON.stringify(sparse),
      [`${SITE}/rest/api/3/issue/SPL-1/comment?orderBy=-created&maxResults=10`]: fx("jira-comments-empty.json"),
      [`${SITE}/rest/api/3/issue/SPL-1/transitions`]: JSON.stringify({ transitions: [] }),
    };
    const c = client(route(routes));
    const issue = await getIssue(c, "SPL-1");
    expect(issue.description).toBe("");
    expect(issue.assignee).toBeUndefined();
    expect(issue.parentKey).toBe("EPI-9");
    expect(issue.labels).toEqual([]);
    expect(issue.type).toBe("");
    expect(issue.transitions).toEqual([]);
  });

  it("404 maps to NotFound", async () => {
    const routes404: Record<string, string> = {
      [`${SITE}/rest/api/3/issue/NOPE-1?fields=summary,description,status,issuetype,assignee,reporter,parent,labels`]: "__404__",
    };
    const c = client(route(routes404));
    await expect(getIssue(c, "NOPE-1")).rejects.toMatchObject({ code: "NotFound" });
  });

  it("refuses an invalid key before any request", async () => {
    const calls: { url: string }[] = [];
    const c = client(route({}, calls));
    await expect(getIssue(c, "not a key")).rejects.toMatchObject({ code: "InvalidSite" });
    expect(calls).toHaveLength(0);
  });
});

describe("getComments", () => {
  it("returns the newest comments converted to text", async () => {
    const routes: Record<string, string> = {
      [`${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=5`]: fx("jira-comments-empty.json"),
    };
    const c = client(route(routes));
    await expect(getComments(c, "BBO-99", 5)).resolves.toEqual([]);
  });
});

describe("getTransitions", () => {
  it("maps id, action label and resulting status", async () => {
    const routes: Record<string, string> = {
      [`${SITE}/rest/api/3/issue/BBO-99/transitions`]: fx("jira-transitions-bbo99.json"),
    };
    const c = client(route(routes));
    const ts = await getTransitions(c, "BBO-99");
    expect(ts.map((t) => [t.id, t.name, t.toStatus])).toContainEqual(["31", "Done", "Done"]);
  });
});

describe("searchIssues", () => {
  it("sends the JQL body and maps rows; keeps the next token when not last", async () => {
    const calls: { url: string; body?: string }[] = [];
    const routes: Record<string, string> = { [`${SITE}/rest/api/3/search/jql`]: fx("jira-search-page1.json") };
    const c = client(route(routes, calls));
    const page = await searchIssues(c, 'project = BBO ORDER BY created DESC');
    expect(page.results).toHaveLength(3);
    expect(page.results[0]!.key).toBe("BBO-100");
    expect(page.results[0]!.url).toBe(`${SITE}/browse/BBO-100`);
    expect(page.next).toBe("EXAMPLE_NEXT_PAGE_TOKEN");
    const sent = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    expect(sent.jql).toBe("project = BBO ORDER BY created DESC");
    expect(sent.maxResults).toBe(20);
    expect(sent.fields).toEqual(["summary", "status", "assignee"]);
  });

  it("no next token on the last page", async () => {
    const routes: Record<string, string> = { [`${SITE}/rest/api/3/search/jql`]: fx("jira-search-lastpage.json") };
    const c = client(route(routes));
    const page = await searchIssues(c, "x", { maxResults: 51 });
    expect(page.next).toBeUndefined();
  });

  it("invalid JQL surfaces the server detail verbatim", async () => {
    const fetch: Fetcher = async () => ({ status: 400, headers: {}, body: streamOf([fx("jira-error-jql.json")]) });
    const c = client(fetch);
    const e = await searchIssues(c, "project").catch((x) => x);
    expect(e.code).toBe("Upstream");
    expect(e.message).toContain("JQL");
  });
});

describe("addComment", () => {
  it("posts the body as ADF and returns the comment id", async () => {
    const calls: { url: string; body?: string }[] = [];
    const routes: Record<string, string> = { [`${SITE}/rest/api/3/issue/BBO-99/comment`]: fx("jira-comment-post-response.json") };
    const c = client(route(routes, calls));
    await expect(addComment(c, "bbo-99", "hello")).resolves.toEqual({ id: "63124" });
    const sent = JSON.parse(calls[0]!.body!) as { body: Record<string, unknown> };
    expect(sent.body).toEqual(textToAdf("hello"));
  });
});

describe("transitionIssue", () => {
  it("posts the transition id (204)", async () => {
    const calls: { url: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, body: init.body });
      return { status: 204, headers: {}, body: null };
    };
    const c = client(fetch);
    await expect(transitionIssue(c, "BBO-99", "31")).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe(`${SITE}/rest/api/3/issue/BBO-99/transitions`);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ transition: { id: "31" } });
  });

  it("surfaces the server 400 for an invalid transition id", async () => {
    const fetch: Fetcher = async () => ({ status: 400, headers: {}, body: streamOf([fx("jira-error-transition.json")]) });
    const c = client(fetch);
    const e = await transitionIssue(c, "BBO-99", "99999").catch((x) => x);
    expect(e.code).toBe("Upstream");
    expect(e.message).toContain("not valid");
  });
});

describe("getComments (with content)", () => {
  it("converts comment bodies via ADF and maps author/created", async () => {
    const body = JSON.stringify({
      comments: [{
        id: "1",
        author: { displayName: "Someone" },
        created: "2026-01-01T00:00:00.000+0200",
        body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }] },
      }],
      total: 1,
    });
    const routes: Record<string, string> = { [`${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=10`]: body };
    const c = client(route(routes));
    await expect(getComments(c, "BBO-99", 10)).resolves.toEqual([{ id: "1", author: "Someone", created: "2026-01-01T00:00:00.000+0200", body: "hi" }]);
  });

  it("maps missing author to 'unknown' and missing fields to defaults", async () => {
    const body = JSON.stringify({ comments: [{ id: 2 }] });
    const routes: Record<string, string> = { [`${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=1`]: body };
    const c = client(route(routes));
    await expect(getComments(c, "BBO-99", 1)).resolves.toEqual([{ id: "2", author: "unknown", created: "", body: "" }]);
  });
});

describe("resolvedCreateIssueType", () => {
  const META_URL = `${SITE}/rest/api/3/issue/createmeta/ASD?expand=projects.issuetypes.fields`;
  const META = {
    projects: [{
      id: 10000, key: "ASD", name: "Example",
      issueTypes: [
        { id: 10002, name: "Task", subTask: false, idStatus: "available", fields: {} },
        { id: 10001, name: "Story", subTask: false, idStatus: "available", fields: { summary: [{ name: "summary", required: true }] } },
      ],
    }],
  };
  const META_NO_STORY = {
    projects: [{
      id: 10000, key: "ASD", name: "Example",
      issueTypes: [
        { id: 10002, name: "Task", subTask: false, idStatus: "available", fields: { summary: [{ name: "summary", required: true }] } },
        { id: 10003, name: "Sub-task", subTask: true, idStatus: "available", fields: {} },
      ],
    }],
  };

  it("keeps a valid issuetype as the server spells it and returns its required fields", async () => {
    const c = client(route({ [META_URL]: JSON.stringify(META) }));
    await expect(resolvedCreateIssueType(c, "ASD", "story")).resolves.toEqual({ issuetype: "Story", requiredFields: ["summary"] });
  });

  it("defaults to Story when none is given (ASD-8: createmeta has no project-level default)", async () => {
    const c = client(route({ [META_URL]: JSON.stringify(META) }));
    await expect(resolvedCreateIssueType(c, "ASD", undefined)).resolves.toMatchObject({ issuetype: "Story" });
  });

  it("falls back to the first creatable type when Story is absent (documented interpretation)", async () => {
    const c = client(route({ [META_URL]: JSON.stringify(META_NO_STORY) }));
    await expect(resolvedCreateIssueType(c, "ASD", undefined)).resolves.toMatchObject({ issuetype: "Task" });
  });

  it("rejects an unknown issuetype before any create, listing the valid ones", async () => {
    const calls: { url: string }[] = [];
    const c = client(route({ [META_URL]: JSON.stringify(META) }, calls));
    const e = await resolvedCreateIssueType(c, "ASD", "Bug").catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(String(e.message)).toContain("issuetype 'Bug' is not available for project ASD");
    expect(String(e.message)).toContain("Task, Story");
    expect(calls.map((x) => x.url)).toEqual([META_URL]);
  });

  it("refuses a project with no creatable types", async () => {
    const noTypes = { projects: [{ id: 1, key: "ASD", name: "E", issueTypes: [] }] };
    const c = client(route({ [META_URL]: JSON.stringify(noTypes) }));
    const e = await resolvedCreateIssueType(c, "ASD").catch((x) => x);
    expect(String(e.message)).toContain("no creatable issue types");
  });

  it("carries the server 404 errorMessages in opts.detail when createmeta is unreadable", async () => {
    const c = client(route({ [META_URL]: "__404__" }));
    const e = await resolvedCreateIssueType(c, "ASD").catch((x) => x);
    expect(e).toBeInstanceOf(AtlassianError);
    expect(e.code).toBe("NotFound");
    expect(e.opts?.detail).toBeTruthy();
    expect(String(e.opts?.detail)).toMatch(/permission|exist/i);
  });
});

describe("unfillableRequiredFields", () => {
  it("is empty for fields the tool supplies (summary, description, assignee)", () => {
    expect(unfillableRequiredFields(["summary", "Description", "assignee"])).toEqual([]);
  });
  it("names every required field the tool cannot supply", () => {
    expect(unfillableRequiredFields(["summary", "customfield_10010", "components"])).toEqual(["customfield_10010", "components"]);
  });
  it("ignores empty field names", () => {
    expect(unfillableRequiredFields(["", "  "])).toEqual([]);
  });
});

describe("getIssueSummary", () => {
  it("reads the current summary from ?fields=summary", async () => {
    const routes: Record<string, string> = {
      [`${SITE}/rest/api/3/issue/BBO-99?fields=summary`]: JSON.stringify({ key: "BBO-99", fields: { summary: "Duplicate records" } }),
    };
    const c = client(route(routes));
    await expect(getIssueSummary(c, "bbo-99")).resolves.toBe("Duplicate records");
  });

  it("maps a missing summary to an empty string", async () => {
    const routes: Record<string, string> = {
      [`${SITE}/rest/api/3/issue/BBO-99?fields=summary`]: JSON.stringify({ key: "BBO-99", fields: {} }),
    };
    const c = client(route(routes));
    await expect(getIssueSummary(c, "BBO-99")).resolves.toBe("");
  });
});

describe("updateIssueSummary", () => {
  const PUT_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=summary`;

  it("PUTs ?fields=summary with a plain-string body (no ADF)", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      return { status: 204, headers: {}, body: null };
    };
    const c = client(fetch);
    await expect(updateIssueSummary(c, "bbo-99", "New title")).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: PUT_URL, method: "PUT" });
    expect(JSON.parse(calls[0]!.body!)).toEqual({ fields: { summary: "New title" } });
  });

  it("does not retry a 5xx PUT (D12): exactly one PUT attempt", async () => {
    let puts = 0;
    const fetch: Fetcher = async (_u, init) => {
      if (init.method === "PUT") puts += 1;
      return { status: 500, headers: {}, body: streamOf(["boom"]) };
    };
    const c = client(fetch);
    await expect(updateIssueSummary(c, "BBO-99", "x")).rejects.toMatchObject({ code: "Upstream" });
    expect(puts).toBe(1);
  });

  it("maps a PUT 404 to a NotFound error (key deleted after the pre-read GET)", async () => {
    const fetch: Fetcher = async (_u, init) =>
      init.method === "PUT" ? { status: 404, headers: {}, body: streamOf([fx("jira-error-404.json")]) } : { status: 200, headers: {}, body: streamOf([JSON.stringify({ key: "NOPE-1", fields: { summary: "old" } })]) };
    const c = client(fetch);
    await expect(updateIssueSummary(c, "NOPE-1", "new")).rejects.toMatchObject({ code: "NotFound" });
  });

  it("maps a PUT 403 to a NoAccess permission error", async () => {
    const fetch: Fetcher = async (_u, init) =>
      init.method === "PUT"
        ? { status: 403, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["You do not have permission to edit this issue."] })]) }
        : { status: 200, headers: {}, body: streamOf([JSON.stringify({ key: "BBO-99", fields: { summary: "old" } })]) };
    const c = client(fetch);
    const e = await updateIssueSummary(c, "BBO-99", "new").catch((x) => x);
    expect(e).toBeInstanceOf(AtlassianError);
    expect(e.code).toBe("NoAccess");
  });
});

describe("requireJql", () => {
  it("refuses an empty JQL", () => {
    expect(() => requireJql("  ")).toThrow("jql must not be empty");
    expect(requireJql("project = X")).toBe("project = X");
  });
});
