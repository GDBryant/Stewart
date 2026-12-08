// M3: atlassianTools — connect flow, jira_issue, jira_search; projection + DATA_MARKER.
import { describe, expect, it, vi } from "vitest";
import { streamOf, type Fetcher } from "@stewart/kernel";
import type { Tool, ToolExecCtx } from "@stewart/tools";
import { atlassianTools, DATA_MARKER, projectOutput } from "../src/api.js";
import { AtlassianCredentials } from "../src/credentials.js";
import type { Interaction, Prompt } from "@stewart/interaction";

const SITE = "https://example.atlassian.net";
const ISSUE = {
  key: "BBO-99",
  fields: {
    summary: "Duplicate records",
    status: { name: "In Development", statusCategory: { key: "indeterminate" } },
    issuetype: { name: "Story" },
    assignee: { displayName: "Example User" },
    reporter: { displayName: "Example User" },
    description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Desc body" }] }] },
  },
};
const ISSUE_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=summary,description,status,issuetype,assignee,reporter,parent,labels`;
const COMMENTS = { comments: [{ id: "1", author: { displayName: "Example User" }, created: "2026-01-01T00:00:00.000+0200", body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "a comment" }] }] } }] };
const COMMENTS_URL = `${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=10`;
const TRANSITIONS = { transitions: [{ id: "4", name: "Deployment Ready", to: { name: "QA Deployment Ready" } }] };
const TRANSITIONS_URL = `${SITE}/rest/api/3/issue/BBO-99/transitions`;
const SEARCH_URL = `${SITE}/rest/api/3/search/jql`;
const SEARCH = { isLast: true, issues: [{ key: "BBO-100", fields: { summary: "Fix bug", status: { name: "To Do" }, assignee: { displayName: "Example User" } } }] };
const PAGE_URL = `${SITE}/wiki/rest/api/content/998408194?expand=space,version,body.storage`;
const PAGE_CHILDREN_URL = `${SITE}/wiki/api/v2/pages/998408194/direct-children?limit=50`;
const CQL_URL = (limit: number) => `${SITE}/wiki/rest/api/search?cql=type%20%3D%20page&limit=${limit}`;
const CONF_PAGE = { id: "998408194", title: "Aurora Delivery Report", space: { key: "BO" }, version: { number: 3 }, body: { storage: { value: "<p><strong>Status:</strong> ON TRACK</p>" } }, _links: { webui: "/spaces/BO/pages/998408194/Aurora+Report" } };
const CONF_CHILDREN = { results: [{ id: "163901", title: "Meeting notes", type: "page" }] };
const CONF_CQL = { results: [{ content: { id: "998408194", title: "Aurora Delivery Report", type: "page", space: { key: "BO" }, _links: { webui: "/spaces/BO/pages/998408194/Aurora+Report" } } }], totalSize: 1 };

interface CredsOpts {
  routes?: Record<string, string>;
  connected?: boolean;
  status?: "connected" | "not_authenticated";
  fetch?: Fetcher;
}

async function creds(opts: CredsOpts & { token?: string } = {}): Promise<AtlassianCredentials> {
  const token = opts.token ?? "tok";
  const routeMap = opts.routes ?? {};
  const fetch: Fetcher = opts.fetch ?? (async (url) => {
    const body = routeMap[url];
    if (body === undefined) throw new Error(`no route for ${url}`);
    return { status: 200, headers: {}, body: streamOf([body]) };
  });
  const secretValues: Record<string, string> = {};
  const c = new AtlassianCredentials({
    fetch,
    secretValues: { set: (k, v) => void (secretValues[k] = v), delete: (k) => void delete secretValues[k] },
    saveSites: async () => {},
  });
  if (opts.status === "connected" || opts.connected) {
    const secrets = { get: async () => token, set: async () => {}, delete: async () => {} };
    await c.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }], secrets);
  } else if (opts.status === "not_authenticated") {
    await c.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }], { get: async () => undefined, set: async () => {}, delete: async () => {} });
  }
  return c;
}

const R = (o: CredsOpts): CredsOpts => ({ ...o, routes: { ...(o.routes ?? {}), [ISSUE_URL]: JSON.stringify(ISSUE), [COMMENTS_URL]: JSON.stringify(COMMENTS), [TRANSITIONS_URL]: JSON.stringify(TRANSITIONS) } });

function interactionWith(answer: string): Interaction & { prompts: Prompt<string>[] } {
  const prompts: Prompt<string>[] = [];
  const ask = vi.fn(async (p: Prompt<string>) => {
    prompts.push(p);
    return { kind: "answered" as const, value: answer };
  });
  return { ask, prompts } as unknown as Interaction & { prompts: Prompt<string>[] };
}

function toolByName(tools: Tool[], name: string): Tool {
  const t = tools.find((x) => x.spec.name === name);
  if (!t) throw new Error(`tool ${name} not found; have ${tools.map((x) => x.spec.name).join(",")}`);
  return t;
}

async function run(t: Tool, args: Record<string, unknown>, ctx?: ToolExecCtx): Promise<string> {
  return (await t.execute(args as never, null, new AbortController().signal, ctx)) as string;
}

const deps = (c: AtlassianCredentials, answer = "Skip") => ({ credentials: c, interaction: interactionWith(answer), sessionId: "s1", runId: "r1", roleId: "lead" });

describe("atlassianTools", () => {
  it("read-tool and connect descriptions name the atlassian-plan skill (D5)", async () => {
    const c = await creds(R({ status: "connected" }));
    for (const name of ["atlassian_connect", "jira_issue"]) {
      expect(toolByName(atlassianTools(deps(c)), name).spec.description).toContain("load_skill atlassian-plan");
    }
  });

  it("exposes only atlassian_connect when no site is connected", async () => {
    const c = await creds({});
    const tools = atlassianTools(deps(c));
    expect(tools.map((t) => t.spec.name)).toEqual(["atlassian_connect"]);
  });

  it("exposes connect + jira read + confluence read + jira write tools when a site is connected", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c));
    expect(tools.map((t) => t.spec.name)).toEqual(["atlassian_connect", "jira_issue", "jira_search", "confluence_page", "confluence_search", "jira_comment", "jira_transition", "jira_move_status", "confluence_write_page", "jira_create_issue", "jira_edit_description", "jira_edit_summary"]);
  });
});

describe("atlassian_connect", () => {
  it("asks the user and reports the connected site", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c, "I've connected it"));
    const out = await run(toolByName(tools, "atlassian_connect"), { reason: "read BBO-99" });
    expect(out).toContain("example.atlassian.net");
  });

  it("returns the fixed message when the session already skipped", async () => {
    const c = await creds(R({ status: "connected" }));
    c.markSkipped("s1");
    const tools = atlassianTools(deps(c));
    const out = await run(toolByName(tools, "atlassian_connect"), { reason: "x" });
    expect(out).toContain("Do not invent");
  });

  it("records Skip and reuses the stored decision on a later call", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c, "Skip"));
    const t = toolByName(tools, "atlassian_connect");
    const first = await run(t, { reason: "x" });
    expect(first).toContain("Do not invent");
    expect(c.isSkipped("s1")).toBe(true);
    const second = await run(t, { reason: "x" });
    expect(second).toContain("Do not invent");
  });

  it("shows the rejected-token site in the prompt when one is not_authenticated", async () => {
    const c = await creds(R({ status: "not_authenticated" }));
    const inter = interactionWith("I've connected it");
    const tools = atlassianTools({ credentials: c, interaction: inter, sessionId: "s1", runId: "r1", roleId: "lead" });
    await run(toolByName(tools, "atlassian_connect"), { reason: "read a ticket" });
    const p = inter.prompts[0] as Extract<Prompt<string>, { kind: "question" }>;
    expect(p.topic).toBe("atlassian_access");
    expect(p.question).toContain("rejected or has expired");
    expect(p.question).toContain("example.atlassian.net");
    expect(p.options).toEqual(["I've connected it", "Skip"]);
  });
});

describe("jira_issue", () => {
  it("reads the issue and prepends the DATA_MARKER", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c));
    const out = await run(toolByName(tools, "jira_issue"), { key: "bbo-99" });
    expect(out.startsWith(DATA_MARKER)).toBe(true);
    expect(out).toContain("BBO-99: Duplicate records");
    expect(out).toContain("Status: In Development (indeterminate)");
    expect(out).toContain("Desc body");
    expect(out).toContain("a comment");
    expect(out).toContain("Deployment Ready → QA Deployment Ready");
  });

  it("redacts via ctx.projectText and flags ctx.projected", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c));
    const ctx: ToolExecCtx = {
      projectText: (text) => ({ status: "redacted", text: text.replace("Desc body", "[REDACTED]"), count: 1, kinds: ["password"] }),
    };
    const out = await run(toolByName(tools, "jira_issue"), { key: "bbo-99" }, ctx);
    expect(out).toContain("[REDACTED]");
    expect(out).not.toContain("Desc body");
    expect(ctx.projected).toBe(true);
  });

  it("fails with a fixed message when output is uninspectable", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c));
    const ctx: ToolExecCtx = { projectText: () => ({ status: "uninspectable", reason: "binary" }) };
    await expect(run(toolByName(tools, "jira_issue"), { key: "bbo-99" }, ctx)).rejects.toThrow(/inspect/);
  });

  it("401 returns actionable text and does not leak the token", async () => {
    const fetch: Fetcher = async () => ({ status: 401, headers: {}, body: streamOf(["Client must be authenticated to access this resource."]) });
    const c = await creds({ status: "connected", fetch, token: "sekrit-token" });
    const tools = atlassianTools(deps(c));
    const e = await run(toolByName(tools, "jira_issue"), { key: "BBO-99" }).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(String(e.message)).toMatch(/atlassian_connect|rejected/);
    expect(String(e.message)).not.toContain("sekrit-token");
  });

  it("404 returns a no-retry not-found message", async () => {
    const fetch: Fetcher = async (url) => {
      if (url === ISSUE_URL) return { status: 404, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["Issue does not exist or you do not have permission to see it."] })]) };
      return { status: 200, headers: {}, body: streamOf([JSON.stringify({ transitions: [] })]) };
    };
    const c = await creds({ status: "connected", fetch });
    const tools = atlassianTools(deps(c));
    const e = await run(toolByName(tools, "jira_issue"), { key: "BBO-99" }).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(String(e.message)).toMatch(/not found|permission/);
  });

  it("rejects an invalid key before any network call", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c));
    await expect(run(toolByName(tools, "jira_issue"), { key: "nope" })).rejects.toThrow(/Jira issue key/);
  });

  it("with multiple connected sites, refuses without an explicit site and resolves with one", async () => {
    const routeMap: Record<string, string> = { [ISSUE_URL]: JSON.stringify(ISSUE), [COMMENTS_URL]: JSON.stringify(COMMENTS), [TRANSITIONS_URL]: JSON.stringify(TRANSITIONS) };
    const fetch: Fetcher = async (url) => {
      const body = routeMap[url];
      if (body === undefined) throw new Error(`no route for ${url}`);
      return { status: 200, headers: {}, body: streamOf([body]) };
    };
    const secretValues: Record<string, string> = {};
    const c = new AtlassianCredentials({ fetch, secretValues: { set: (k, v) => void (secretValues[k] = v), delete: (k) => void delete secretValues[k] }, saveSites: async () => {} });
    const secrets = { get: async () => "tok", set: async () => {}, delete: async () => {} };
    await c.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }, { site: "other.atlassian.net", email: "you@" }], secrets);
    const tools = atlassianTools(deps(c));
    const t = toolByName(tools, "jira_issue");
    await expect(run(t, { key: "BBO-99" })).rejects.toThrow(/Multiple Atlassian sites/);
    const out = await run(t, { key: "BBO-99", site: "example.atlassian.net" });
    expect(out).toContain("BBO-99: Duplicate records");
  });
});

describe("jira_search", () => {
  it("returns a compact table", async () => {
    const c = await creds(R({ status: "connected", routes: { [SEARCH_URL]: JSON.stringify(SEARCH) } }));
    const tools = atlassianTools(deps(c));
    const out = await run(toolByName(tools, "jira_search"), { jql: "project = BBO" });
    expect(out.startsWith(DATA_MARKER)).toBe(true);
    expect(out).toContain("BBO-100 | To Do | Example User | Fix bug");
  });

  it("refuses an empty JQL", async () => {
    const c = await creds(R({ status: "connected", routes: { [SEARCH_URL]: JSON.stringify(SEARCH) } }));
    const tools = atlassianTools(deps(c));
    await expect(run(toolByName(tools, "jira_search"), { jql: "  " })).rejects.toThrow(/non-empty/);
  });

  it("clamps maxResults to 1..50", async () => {
    const c = await creds(R({ status: "connected", routes: { [SEARCH_URL]: JSON.stringify(SEARCH) } }));
    const tools = atlassianTools(deps(c));
    const out = await run(toolByName(tools, "jira_search"), { jql: "project = BBO", maxResults: 999 });
    expect(out).toContain("BBO-100");
  });
});

describe("confluence_page", () => {
  const conf = (extra: Record<string, string> = {}) =>
    creds({ status: "connected", routes: { [PAGE_URL]: JSON.stringify(CONF_PAGE), [PAGE_CHILDREN_URL]: JSON.stringify(CONF_CHILDREN), ...extra } });

  it("reads the page (id, title, converted body, children) and prepends the DATA_MARKER", async () => {
    const c = await conf();
    const out = await run(toolByName(atlassianTools(deps(c)), "confluence_page"), { page: "998408194" });
    expect(out.startsWith(DATA_MARKER)).toBe(true);
    expect(out).toContain("998408194: Aurora Delivery Report");
    expect(out).toContain(`URL: ${SITE}/wiki/spaces/BO/pages/998408194/Aurora+Report`);
    expect(out).toContain("**Status:** ON TRACK");
    expect(out).toContain("Children (1):");
    expect(out).toContain("163901: Meeting notes (https://example.atlassian.net/wiki/pages/viewpage.action?pageId=163901)");
  });

  it("accepts a full page URL and resolves its site", async () => {
    const c = await conf();
    const out = await run(toolByName(atlassianTools(deps(c)), "confluence_page"), { page: `${SITE}/wiki/spaces/BO/pages/998408194/Aurora+Report` });
    expect(out).toContain("998408194: Aurora Delivery Report");
  });

  it("a bodyless page prints the fixed do-not-guess line, not invented text", async () => {
    const bodyless = `${SITE}/wiki/rest/api/content/1?expand=space,version,body.storage`;
    const bodylessKids = `${SITE}/wiki/api/v2/pages/1/direct-children?limit=50`;
    const c = await conf({ [bodyless]: JSON.stringify({ id: "1", title: "T", body: {}, _links: { webui: "/x" } }), [bodylessKids]: JSON.stringify(CONF_CHILDREN) });
    const out = await run(toolByName(atlassianTools(deps(c)), "confluence_page"), { page: "1" });
    expect(out).toContain("(body not returned by the API");
  });

  it("404 returns a no-retry not-found message", async () => {
    const fetch: Fetcher = async () => ({ status: 404, headers: {}, body: streamOf(["Page does not exist or you do not have permission to see it."]) });
    const c = await creds({ status: "connected", fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "confluence_page"), { page: "998408194" }).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(String(e.message)).toMatch(/not found|permission/i);
  });

  it("rejects a non-id, non-URL page before any network call", async () => {
    const c = await conf();
    await expect(run(toolByName(atlassianTools(deps(c)), "confluence_page"), { page: "hello" })).rejects.toThrow(/page/);
  });
});

describe("confluence_search", () => {
  const conf = (limit = 15) => creds({ status: "connected", routes: { [CQL_URL(limit)]: JSON.stringify(CONF_CQL) } });

  it("returns a compact table with totalSize", async () => {
    const c = await conf();
    const out = await run(toolByName(atlassianTools(deps(c)), "confluence_search"), { cql: "type = page" });
    expect(out.startsWith(DATA_MARKER)).toBe(true);
    expect(out).toContain("998408194 | BO | Aurora Delivery Report");
    expect(out).toContain("1 of 1 matches");
  });

  it("refuses an empty CQL before any network call", async () => {
    const c = await conf();
    await expect(run(toolByName(atlassianTools(deps(c)), "confluence_search"), { cql: "  " })).rejects.toThrow(/cql must not be empty/);
  });

  it("clamps maxResults to 1..25", async () => {
    const c = await conf(25);
    const out = await run(toolByName(atlassianTools(deps(c)), "confluence_search"), { cql: "type = page", maxResults: 999 });
    expect(out).toContain("Aurora Delivery Report");
  });
});

describe("jira_comment", () => {
  const COMMENT_URL = `${SITE}/rest/api/3/issue/BBO-99/comment`;
  const POSTED = { id: "63124" };
  const commentCreds = (over: CredsOpts = {}) =>
    creds({ status: "connected", routes: { [COMMENT_URL]: JSON.stringify(POSTED) }, ...over });

  it("preview is kind other with the per-issue category and the external group (D16/D21)", async () => {
    const c = await commentCreds();
    const t = toolByName(atlassianTools(deps(c)), "jira_comment");
    expect(t.requiresApproval).toBe(true);
    expect(t.category).toBe("ATLASSIAN");
    expect(await t.preview!({ key: "bbo-99", body: "hi" })).toEqual({ kind: "other", category: "ATLASSIAN:BBO-99", external: { group: "ATLASSIAN" } });
    // invalid key → bare category, still external
    expect(await t.preview!({ key: "not a key", body: "hi" })).toEqual({ kind: "other", category: "ATLASSIAN", external: { group: "ATLASSIAN" } });
  });

  it("posts the ADF body and reports the comment id", async () => {
    const calls: { url: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, body: init.body });
      return { status: 200, headers: {}, body: streamOf([JSON.stringify(POSTED)]) };
    };
    const c = await commentCreds({ fetch });
    const out = await run(toolByName(atlassianTools(deps(c)), "jira_comment"), { key: "BBO-99", body: "hello\nworld" });
    expect(out).toBe("Comment added to BBO-99 (id: 63124).");
    const posted = JSON.parse(calls[0].body!);
    expect(calls[0].url).toBe(COMMENT_URL);
    expect(posted.body.type).toBe("doc");
    expect(JSON.stringify(posted.body)).toContain("hello");
  });

  it("refuses a secret-flagged body with no network call (D17)", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async (url) => { calls.push({ url }); return { status: 200, headers: {}, body: streamOf([JSON.stringify(POSTED)]) }; };
    const c = await commentCreds({ fetch });
    const ctx: ToolExecCtx = { projectText: () => ({ status: "redacted", text: "x" }) };
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_comment"), { key: "BBO-99", body: "pw: hunter2" }, ctx)).rejects.toThrow(/secret/);
    expect(calls).toHaveLength(0);
  });

  it("does not retry a 5xx (D12): the first failed POST is the only request", async () => {
    let n = 0;
    const fetch: Fetcher = async () => {
      n++;
      return { status: 500, headers: {}, body: streamOf(["boom"]) };
    };
    const c = await commentCreds({ fetch });
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_comment"), { key: "BBO-99", body: "hi" })).rejects.toThrow(/500|upstream/i);
    expect(n).toBe(1);
  });

  it("rejects an invalid key and an empty body before any network call", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async (url) => { calls.push({ url }); return { status: 200, headers: {}, body: streamOf([JSON.stringify(POSTED)]) }; };
    const c = await commentCreds({ fetch });
    const t = toolByName(atlassianTools(deps(c)), "jira_comment");
    await expect(run(t, { key: "nope", body: "hi" })).rejects.toThrow(/invalid/i);
    await expect(run(t, { key: "BBO-99", body: "  " })).rejects.toThrow(/non-empty/);
    expect(calls).toHaveLength(0);
  });
});

describe("jira_transition", () => {
  const TRANSITION_URL = `${SITE}/rest/api/3/issue/BBO-99/transitions`;
  const transitionCreds = (over: CredsOpts = {}) =>
    creds({ status: "connected", routes: { [TRANSITION_URL]: JSON.stringify(TRANSITIONS), [`${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=10`]: JSON.stringify(COMMENTS) }, ...over });

  it("preview is kind other with the per-issue category and the external group", async () => {
    const c = await transitionCreds();
    const t = toolByName(atlassianTools(deps(c)), "jira_transition");
    expect(t.requiresApproval).toBe(true);
    expect(await t.preview!({ key: "BBO-99", transitionId: "4" })).toEqual({ kind: "other", category: "ATLASSIAN:BBO-99", external: { group: "ATLASSIAN" } });
  });

  it("transitions when the id is in the live allowed set", async () => {
    const calls: { url: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, body: init.body });
      const body = calls.length === 1 ? JSON.stringify(TRANSITIONS) : "{}";
      return { status: 200, headers: {}, body: streamOf([body]) };
    };
    const c = await transitionCreds({ fetch });
    const out = await run(toolByName(atlassianTools(deps(c)), "jira_transition"), { key: "BBO-99", transitionId: "4" });
    expect(out).toBe("Transitioned BBO-99 via Deployment Ready → QA Deployment Ready.");
    expect(JSON.parse(calls[1].body!)).toEqual({ transition: { id: "4" } });
  });

  it("rejects an id not in the allowed set, listing the allowed ones, with no POST", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async (url) => { calls.push({ url }); return { status: 200, headers: {}, body: streamOf([JSON.stringify(TRANSITIONS)]) }; };
    const c = await transitionCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_transition"), { key: "BBO-99", transitionId: "9" }).catch((x) => x);
    expect(String(e.message)).toContain("Invalid transitionId '9' for BBO-99");
    expect(String(e.message)).toContain("4 (Deployment Ready → QA Deployment Ready)");
    // only the GET transitions call happened
    expect(calls).toHaveLength(1);
  });
});

describe("jira_move_status", () => {
  const TRANSITION_URL = `${SITE}/rest/api/3/issue/BBO-99/transitions`;
  const STATUS_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=status`;
  const STATUS = { fields: { status: { name: "In Development" } } };
  const TWO_TARGETS = { transitions: [
    { id: "4", name: "Deployment Ready", to: { name: "QA Deployment Ready" } },
    { id: "7", name: "Done", to: { name: "Done" } },
    { id: "8", name: "Re-opened to QA", to: { name: "QA Deployment Ready" } },
  ] };
  const moveCreds = (transitions: Record<string, unknown>, over: CredsOpts = {}) =>
    creds({ status: "connected", routes: { [TRANSITIONS_URL]: JSON.stringify(transitions), [STATUS_URL]: JSON.stringify(STATUS) }, ...over });

  it("is a read tool: no approval, awaits the user, exposed only when a site is connected", async () => {
    const c = await moveCreds(TRANSITIONS);
    const t = toolByName(atlassianTools(deps(c, "QA Deployment Ready")), "jira_move_status");
    expect(t.requiresApproval).toBe(false);
    expect(t.awaitsUser).toBe(true);
    expect(t.category).toBeUndefined();
  });

  it("asks the jira_status question with distinct live toStatus names (deduped, server order) + Leave as is, and returns the matching transitionId", async () => {
    const c = await moveCreds(TWO_TARGETS);
    const inter = interactionWith("QA Deployment Ready");
    const t = toolByName(atlassianTools({ credentials: c, interaction: inter, sessionId: "s1", runId: "r1", roleId: "lead" }), "jira_move_status");
    const out = await run(t, { key: "BBO-99" });
    expect(out).toBe("Transition ready: use jira_transition with key BBO-99, transitionId 4 (→ QA Deployment Ready).");
    const p = inter.prompts[0] as Extract<Prompt<string>, { kind: "question" }>;
    expect(p.topic).toBe("jira_status");
    expect(p.question).toBe("Move to status BBO-99 (currently In Development)?");
    expect(p.options).toEqual(["QA Deployment Ready", "Done", "Leave as is"]);
  });

  it("a 'Leave as is' answer leaves the issue untouched and performs no write", async () => {
    const c = await moveCreds(TRANSITIONS);
    const out = await run(toolByName(atlassianTools(deps(c, "Leave as is")), "jira_move_status"), { key: "BBO-99" });
    expect(out).toBe("BBO-99 left as is (currently In Development); no transition performed.");
  });

  it("returns the fixed message with no prompt when no transitions are allowed", async () => {
    const inter = interactionWith("anything");
    const c = await moveCreds({ transitions: [] });
    const t = toolByName(atlassianTools({ credentials: c, interaction: inter, sessionId: "s1", runId: "r1", roleId: "lead" }), "jira_move_status");
    const out = await run(t, { key: "BBO-99" });
    expect(out).toBe("No status move available from In Development for BBO-99.");
    expect(inter.prompts).toHaveLength(0);
  });

  it("rejects an invalid key before any network call", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async (url) => { calls.push({ url }); return { status: 200, headers: {}, body: streamOf([JSON.stringify(TRANSITIONS)]) }; };
    const c = await moveCreds(TRANSITIONS, { fetch });
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_move_status"), { key: "nope" })).rejects.toThrow(/invalid Jira issue key/);
    expect(calls).toHaveLength(0);
  });
});

describe("confluence_write_page", () => {
  const GET_STATE_URL = `${SITE}/wiki/rest/api/content/998408194?expand=space,version,body.storage`;
  const PUT_URL = `${SITE}/wiki/api/v2/pages/998408194`;

  async function writeCreds(state: Record<string, unknown>, over: CredsOpts = {}) {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      if (init.method === "PUT") {
        const v = JSON.parse(init.body!).version.number;
        return { status: 200, headers: {}, body: streamOf([JSON.stringify({ version: { number: v } })]) };
      }
      return { status: 200, headers: {}, body: streamOf([JSON.stringify(state)]) };
    };
    return { calls, c: await creds({ status: "connected", fetch, ...over }) };
  }

  // v1 shapes (GET /wiki/rest/api/content/{id}): space is an object with `key`; body.storage present for every page.
  const withBody = { id: "998408194", title: "Old", version: { number: 1 }, space: { key: "BO" }, body: { storage: { value: "<p>old</p>" } } };
  const emptyBody = { id: "998408194", title: "Old", version: { number: 3 }, space: { key: "BO" }, body: { storage: { value: "  " } } };
  const noBody = { id: "998408194", title: "Old", version: { number: 3 }, space: { key: "BO" }, body: {} };

  it("preview is kind other with the per-page category and the external group", async () => {
    const { c } = await writeCreds(withBody);
    const t = toolByName(atlassianTools(deps(c)), "confluence_write_page");
    expect(t.requiresApproval).toBe(true);
    expect(await t.preview!({ page: "998408194", title: "T", body: "b" })).toEqual({ kind: "other", category: "ATLASSIAN:PAGE:998408194", external: { group: "ATLASSIAN" } });
    expect(await t.preview!({ page: "not a page", title: "T", body: "b" })).toEqual({ kind: "other", category: "ATLASSIAN", external: { group: "ATLASSIAN" } });
  });

  it("writes the page: GET state then PUT the storage-converted body with version+1", async () => {
    const { calls, c } = await writeCreds(withBody);
    const out = await run(toolByName(atlassianTools(deps(c)), "confluence_write_page"), { page: "998408194", title: "New title", body: "# Head\n**bold** text" });
    expect(out).toContain("version 1 → 2");
    expect(out).toContain("previous body replaced");
    expect(out).toContain("viewpage.action?pageId=998408194");
    expect(calls[0]).toMatchObject({ url: GET_STATE_URL, method: "GET" });
    const put = calls[1]!;
    expect(put.url).toBe(PUT_URL);
    expect(put.method).toBe("PUT");
    expect(JSON.parse(put.body!)).toEqual({
      id: "998408194",
      status: "current",
      title: "New title",
      version: { number: 2 },
      body: { storage: { value: "<h1>Head</h1>\n<p><strong>bold</strong> text</p>", representation: "storage" } },
      space: { key: "BO" },
    });
  });

  it("asks for confirmation when the body is empty and writes only on 'Write it'", async () => {
    const { calls, c } = await writeCreds(emptyBody);
    const t = toolByName(atlassianTools(deps(c, "Write it")), "confluence_write_page");
    const out = await run(t, { page: "998408194", title: "T", body: "hello" });
    expect(out).toContain("version 3 → 4");
    expect(out).toContain("body was empty");
    expect(calls.some((x) => x.method === "PUT")).toBe(true);
  });

  it("does not ask for confirmation when body.storage is missing (unknown body ≠ empty)", async () => {
    const { calls, c } = await writeCreds(noBody);
    const i = interactionWith("Skip"); // the default answer would be a refusal — a prompt here would fail the run
    const d = { credentials: c, interaction: i, sessionId: "s1", runId: "r1", roleId: "lead" };
    const out = await run(toolByName(atlassianTools(d), "confluence_write_page"), { page: "998408194", title: "T", body: "hello" });
    expect(out).toContain("previous body replaced");
    expect(calls.some((x) => x.method === "PUT")).toBe(true);
    expect(i.prompts).toHaveLength(0);
  });

  it("refuses the write without a PUT when the empty-body confirmation is declined", async () => {
    const { calls, c } = await writeCreds(emptyBody);
    const t = toolByName(atlassianTools(deps(c, "Cancel")), "confluence_write_page");
    await expect(run(t, { page: "998408194", title: "T", body: "hello" })).rejects.toThrow(/did not confirm/);
    expect(calls.filter((x) => x.method === "PUT")).toHaveLength(0);
  });

  it("refuses a secret-flagged body with no network call (D17)", async () => {
    const { calls, c } = await writeCreds(withBody);
    const ctx: ToolExecCtx = { projectText: () => ({ status: "redacted", text: "x" }) };
    await expect(run(toolByName(atlassianTools(deps(c)), "confluence_write_page"), { page: "998408194", title: "T", body: "pw: hunter2" }, ctx)).rejects.toThrow(/secret/);
    expect(calls).toHaveLength(0);
  });

  it("rejects missing page, title or body before any network call", async () => {
    const { calls, c } = await writeCreds(withBody);
    const t = toolByName(atlassianTools(deps(c)), "confluence_write_page");
    await expect(run(t, { page: "  ", title: "T", body: "b" })).rejects.toThrow(/page id or URL/);
    await expect(run(t, { page: "1", title: "  ", body: "b" })).rejects.toThrow(/title/);
    await expect(run(t, { page: "1", title: "T", body: "  " })).rejects.toThrow(/non-empty body/);
    expect(calls).toHaveLength(0);
  });

  it("accepts a full page URL and resolves its site", async () => {
    const { calls, c } = await writeCreds(withBody);
    const t = toolByName(atlassianTools(deps(c)), "confluence_write_page");
    const out = await run(t, { page: `${SITE}/wiki/spaces/BO/pages/998408194/Some+Page`, title: "T", body: "hello" });
    expect(out).toContain("998408194");
    expect(calls[0]!.url).toBe(GET_STATE_URL);
  });
});

describe("jira_create_issue", () => {
  const CREATE_URL = `${SITE}/rest/api/3/issue`;
  const META_URL = `${SITE}/rest/api/3/issue/createmeta/ASD?expand=projects.issuetypes.fields`;
  const META = {
    projects: [{
      id: 10000, key: "ASD", name: "Example",
      issueTypes: [
        { id: 10002, name: "Task", subTask: false, idStatus: "available", fields: { summary: [{ name: "summary", required: true }] } },
        { id: 10001, name: "Story", subTask: false, idStatus: "available", fields: { summary: [{ name: "summary", required: true }] } },
      ],
    }],
  };
  const CREATED = { id: "62113", key: "ASD-12", self: `${SITE}/rest/api/3/issue/62113` };
  const createCreds = (over: CredsOpts = {}) =>
    creds({ status: "connected", routes: { [CREATE_URL]: JSON.stringify(CREATED), [META_URL]: JSON.stringify(META) }, ...over });

  it("preview is kind other with the bare group category (no key yet) and the external group", async () => {
    const c = await createCreds();
    const t = toolByName(atlassianTools(deps(c)), "jira_create_issue");
    expect(t.requiresApproval).toBe(true);
    expect(t.category).toBe("ATLASSIAN");
    expect(await t.preview!({ project: "ASD", summary: "x" })).toEqual({ kind: "other", category: "ATLASSIAN", external: { group: "ATLASSIAN" } });
  });

  /** A fetcher that answers the preflight GET (META) and the create POST (201 CREATED); records calls. */
  function metaThenCreateFetch(calls: { url: string; method?: string; body?: string }[], over?: { meta?: unknown; postStatus?: number }): Fetcher {
    return async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      if (init.method === "GET") return { status: 200, headers: {}, body: streamOf([JSON.stringify(over?.meta ?? META)]) };
      return { status: over?.postStatus ?? 201, headers: {}, body: streamOf([JSON.stringify(CREATED)]) };
    };
  }

  it("GETs the project meta before the POST and posts the resolved fields (markdown description as ADF)", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const c = await createCreds({ fetch: metaThenCreateFetch(calls) });
    const out = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), {
      project: "ASD", summary: "A ticket", description: "# T\n\n**b**", issuetype: "Story", assignee: "Example User",
    });
    expect(out).toBe(`Created ASD-12: ${SITE}/browse/ASD-12`);
    expect(calls[0]).toMatchObject({ url: META_URL, method: "GET" });
    expect(calls[1]).toMatchObject({ url: CREATE_URL, method: "POST" });
    const fields = JSON.parse(calls[1].body!).fields as Record<string, unknown>;
    expect(fields).toEqual({
      project: { key: "ASD" },
      summary: "A ticket",
      description: { type: "doc", version: 1, content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "T" }] },
        { type: "paragraph", content: [{ type: "text", text: "b", marks: [{ type: "strong" }] }] },
      ] },
      issuetype: { name: "Story" },
      assignee: { name: "Example User" },
    });
  });

  it("defaults to Story when none is given (ASD-8)", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const c = await createCreds({ fetch: metaThenCreateFetch(calls) });
    await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" });
    const fields = JSON.parse(calls[1].body!).fields as Record<string, unknown>;
    expect(fields).toEqual({ project: { key: "ASD" }, summary: "S", issuetype: { name: "Story" } });
  });

  it("passes Bug, Task and Epic through when the project supports them", async () => {
    const allTypes = {
      projects: [{
        id: 10000, key: "ASD", name: "Example",
        issueTypes: [
          { id: 10002, name: "Task", subTask: false, idStatus: "available", fields: {} },
          { id: 10001, name: "Story", subTask: false, idStatus: "available", fields: {} },
          { id: 10004, name: "Bug", subTask: false, idStatus: "available", fields: {} },
          { id: 10000, name: "Epic", subTask: false, idStatus: "available", fields: {} },
        ],
      }],
    };
    for (const type of ["Bug", "Task", "Epic"]) {
      const calls: { url: string; method?: string; body?: string }[] = [];
      const c = await createCreds({ fetch: metaThenCreateFetch(calls, { meta: allTypes }) });
      await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S", issuetype: type });
      const fields = JSON.parse(calls[1].body!).fields as Record<string, unknown>;
      expect(fields["issuetype"]).toEqual({ name: type });
    }
  });

  it("fails with the valid type list when the issuetype is unsupported — no POST (fail-fast, ASD-8)", async () => {
    const calls: { url: string; method?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method });
      if (init.method === "GET") return { status: 200, headers: {}, body: streamOf([JSON.stringify(META)]) };
      return { status: 400, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["Issue type Bug does not exist"] })]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S", issuetype: "Bug" }).catch((x) => x);
    expect(String(e.message)).toContain("issuetype 'Bug' is not available for project ASD");
    expect(String(e.message)).toContain("Task, Story");
    expect(String(e.message)).toContain("No issue was created");
    expect(calls.map((x) => x.method)).toEqual(["GET"]);
  });

  it("fails with the server's 404 text when the preflight 404s — no POST (fail-fast, ASD-8)", async () => {
    const calls: { url: string; method?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method });
      if (init.method === "GET") return { status: 404, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["Project does not exist or you do not have permission to view it."] })]) };
      return { status: 201, headers: {}, body: streamOf([JSON.stringify(CREATED)]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S", issuetype: "Story" }).catch((x) => x);
    expect(String(e.message)).toContain("preflight failed");
    expect(String(e.message)).toContain("Project does not exist or you do not have permission to view it.");
    expect(String(e.message)).toContain("No issue was created");
    expect(calls.map((x) => x.method)).toEqual(["GET"]);
  });

  it("surfaces the preflight 403 server detail and does not POST", async () => {
    const calls: { method?: string }[] = [];
    const fetch: Fetcher = async (_u, init) => {
      calls.push({ method: init.method });
      return { status: 403, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["Permission to view project metadata is denied."] })]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" }).catch((x) => x);
    expect(String(e.message)).toContain("Permission to view project metadata is denied.");
    expect(calls.filter((x) => x.method === "POST")).toHaveLength(0);
  });

  it("surfaces the preflight 500 and does not POST", async () => {
    const calls: { method?: string }[] = [];
    const fetch: Fetcher = async (_u, init) => {
      calls.push({ method: init.method });
      return { status: 500, headers: {}, body: streamOf(["boom"]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" }).catch((x) => x);
    expect(String(e.message)).toMatch(/preflight failed|500/i);
    // the preflight GET is a read (it may retry once on 5xx, D12); the create POST must never happen
    expect(calls.filter((x) => x.method === "POST")).toHaveLength(0);
  });

  // Regression anchored to the real altron capture (ASD-8 live, 2026-12-08): the v3 per-project createmeta
  // route is removed on that site, so Jira answers with a Spring 404 envelope — no errorMessages.
  it("surfaces the altron-shape Spring 404 detail verbatim and does not POST (real captured body)", async () => {
    const calls: { method?: string }[] = [];
    const ALTRON_404 = JSON.stringify({ type: "about:blank", title: "Not Found", status: 404, detail: "No endpoint GET /rest/api/3/issue/createmeta/ASD.", instance: "/rest/api/3/issue/createmeta/ASD" });
    const fetch: Fetcher = async (_u, init) => {
      calls.push({ method: init.method });
      return { status: 404, headers: {}, body: streamOf([ALTRON_404]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" }).catch((x) => x);
    expect(String(e.message)).toContain("No endpoint GET /rest/api/3/issue/createmeta/ASD.");
    expect(String(e.message)).toContain("No issue was created");
    expect(calls.filter((x) => x.method === "POST")).toHaveLength(0);
  });

  it("fails before any POST when the resolved type requires a field the tool cannot supply", async () => {
    const calls: { url: string; method?: string }[] = [];
    const metaWithCustom = {
      projects: [{
        id: 10000, key: "ASD", name: "Example",
        issueTypes: [
          { id: 10001, name: "Story", subTask: false, idStatus: "available", fields: { summary: [{ name: "summary", required: true }], customfield_10010: [{ name: "customfield_10010", required: true }] } },
        ],
      }],
    };
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method });
      if (init.method === "GET") return { status: 200, headers: {}, body: streamOf([JSON.stringify(metaWithCustom)]) };
      return { status: 201, headers: {}, body: streamOf([JSON.stringify(CREATED)]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" }).catch((x) => x);
    expect(String(e.message)).toContain("customfield_10010");
    expect(String(e.message)).toContain("No issue was created");
    expect(calls.map((x) => x.method)).toEqual(["GET"]);
  });

  it("refuses a secret-flagged summary or description with no network call (D17)", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async (url) => { calls.push({ url }); return { status: 201, headers: {}, body: streamOf([JSON.stringify(CREATED)]) }; };
    const c = await createCreds({ fetch });
    const ctx: ToolExecCtx = { projectText: () => ({ status: "redacted", text: "x" }) };
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "pw: hunter2" }, ctx)).rejects.toThrow(/secret/);
    expect(calls).toHaveLength(0);
  });

  it("does not retry a 5xx POST (D12): preflight GET + the first failed POST are the only requests", async () => {
    const calls: { method?: string }[] = [];
    const fetch: Fetcher = async (_u, init) => {
      calls.push({ method: init.method });
      if (init.method === "GET") return { status: 200, headers: {}, body: streamOf([JSON.stringify(META)]) };
      return { status: 500, headers: {}, body: streamOf(["boom"]) };
    };
    const c = await createCreds({ fetch });
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" })).rejects.toThrow(/500|upstream/i);
    expect(calls).toEqual([{ method: "GET" }, { method: "POST" }]);
  });

  it("surfaces the server 400 detail when the create POST itself fails", async () => {
    const fetch: Fetcher = async (_u, init) => {
      if (init.method === "GET") return { status: 200, headers: {}, body: streamOf([JSON.stringify(META)]) };
      return { status: 400, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["The following required fields are not set: Summary"] })]) };
    };
    const c = await createCreds({ fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S" }).catch((x) => x);
    expect(String(e.message)).toContain("required fields are not set");
  });

  it("refuses an unknown site with an actionable message", async () => {
    const c = await createCreds();
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_create_issue"), { project: "ASD", summary: "S", site: "nope.atlassian.net" }).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(String(e.message)).toMatch(/atlassian_connect/);
  });

  it("rejects an empty project or summary before any network call", async () => {
    const calls: { url: string }[] = [];
    const fetch: Fetcher = async (url) => { calls.push({ url }); return { status: 201, headers: {}, body: streamOf([JSON.stringify(CREATED)]) }; };
    const c = await createCreds({ fetch });
    const t = toolByName(atlassianTools(deps(c)), "jira_create_issue");
    await expect(run(t, { project: "  ", summary: "S" })).rejects.toThrow(/project/);
    await expect(run(t, { project: "ASD", summary: "  " })).rejects.toThrow(/summary/);
    expect(calls).toHaveLength(0);
  });
});

describe("jira_edit_description", () => {
  const DESC_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=description,descriptionHTML`;
  const PUT_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=description`;
  const DESC_SET = { id: "63112", key: "BBO-99", fields: { description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "old body" }] }] }, descriptionHTML: "<p>old body</p>" } };
  const DESC_EMPTY = { id: "63112", key: "BBO-99", fields: { description: null, descriptionHTML: null } };

  async function editCreds(desc: unknown, over: CredsOpts = {}) {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      if (init.method === "PUT") return { status: 204, headers: {}, body: null };
      return { status: 200, headers: {}, body: streamOf([JSON.stringify(desc)]) };
    };
    return { calls, c: await creds({ status: "connected", fetch, ...over }) };
  }

  it("preview is kind other with the per-issue category and the external group", async () => {
    const { c } = await editCreds(DESC_SET);
    const t = toolByName(atlassianTools(deps(c)), "jira_edit_description");
    expect(t.requiresApproval).toBe(true);
    expect(t.category).toBe("ATLASSIAN");
    expect(await t.preview!({ key: "bbo-99", description: "x" })).toEqual({ kind: "other", category: "ATLASSIAN:BBO-99", external: { group: "ATLASSIAN" } });
    expect(await t.preview!({ key: "not a key", description: "x" })).toEqual({ kind: "other", category: "ATLASSIAN", external: { group: "ATLASSIAN" } });
  });

  it("replaces a non-empty description: GET first, then PUT the markdown as ADF", async () => {
    const { calls, c } = await editCreds(DESC_SET);
    const out = await run(toolByName(atlassianTools(deps(c)), "jira_edit_description"), { key: "bbo-99", description: "## New\n- one" });
    expect(out).toContain("BBO-99");
    expect(out).toContain("previous description was replaced");
    expect(calls[0]).toMatchObject({ url: DESC_URL, method: "GET" });
    const put = calls[1]!;
    expect(put.url).toBe(PUT_URL);
    expect(put.method).toBe("PUT");
    expect(JSON.parse(put.body!)).toEqual({
      fields: { description: { type: "doc", version: 1, content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "New" }] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] },
      ] } },
    });
  });

  it("asks for confirmation when the description is empty and writes only on 'Write it'", async () => {
    const { calls, c } = await editCreds(DESC_EMPTY);
    const inter = interactionWith("Write it");
    const t = toolByName(atlassianTools({ credentials: c, interaction: inter, sessionId: "s1", runId: "r1", roleId: "lead" }), "jira_edit_description");
    const out = await run(t, { key: "BBO-99", description: "hello" });
    expect(out).toContain("previous description was empty");
    expect(calls.filter((x) => x.method === "PUT")).toHaveLength(1);
    const p = inter.prompts[0] as Extract<Prompt<string>, { kind: "question" }>;
    expect(p.topic).toBe("jira_write");
  });

  it("refuses the write without a PUT when the empty-description confirmation is declined", async () => {
    const { calls, c } = await editCreds(DESC_EMPTY);
    const t = toolByName(atlassianTools(deps(c, "Cancel")), "jira_edit_description");
    await expect(run(t, { key: "BBO-99", description: "hello" })).rejects.toThrow(/did not confirm/);
    expect(calls.filter((x) => x.method === "PUT")).toHaveLength(0);
  });

  it("refuses a secret-flagged description with no network call (D17)", async () => {
    const { calls, c } = await editCreds(DESC_SET);
    const ctx: ToolExecCtx = { projectText: () => ({ status: "redacted", text: "x" }) };
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_edit_description"), { key: "BBO-99", description: "pw: hunter2" }, ctx)).rejects.toThrow(/secret/);
    expect(calls).toHaveLength(0);
  });

  it("does not retry a 5xx PUT (D12): the GET + first PUT are the only requests", async () => {
    const calls: { method?: string }[] = [];
    const fetch: Fetcher = async (_u, init) => {
      calls.push({ method: init.method });
      return init.method === "PUT" ? { status: 500, headers: {}, body: streamOf(["boom"]) } : { status: 200, headers: {}, body: streamOf([JSON.stringify(DESC_SET)]) };
    };
    const c = await creds({ status: "connected", fetch });
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_edit_description"), { key: "BBO-99", description: "x" })).rejects.toThrow(/500|upstream/i);
    expect(calls).toEqual([{ method: "GET" }, { method: "PUT" }]);
  });

  it("surfaces the 404 for a missing issue", async () => {
    const fetch: Fetcher = async () => ({ status: 404, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["Issue does not exist or you do not have permission to see it."] })]) });
    const c = await creds({ status: "connected", fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_edit_description"), { key: "NOPE-1", description: "x" }).catch((x) => x);
    expect(String(e.message)).toMatch(/not found|permission/i);
  });

  it("rejects an invalid key and an empty description before any network call", async () => {
    const { calls, c } = await editCreds(DESC_SET);
    const t = toolByName(atlassianTools(deps(c)), "jira_edit_description");
    await expect(run(t, { key: "nope", description: "x" })).rejects.toThrow(/invalid/i);
    await expect(run(t, { key: "BBO-99", description: "  " })).rejects.toThrow(/non-empty/);
    expect(calls).toHaveLength(0);
  });
});

describe("jira_edit_summary", () => {
  const GET_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=summary`;
  const PUT_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=summary`;

  async function editCreds(over: CredsOpts = {}) {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const fetch: Fetcher = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      if (init.method === "PUT") return { status: 204, headers: {}, body: null };
      return { status: 200, headers: {}, body: streamOf([JSON.stringify({ key: "BBO-99", fields: { summary: "Duplicate records" } })]) };
    };
    return { calls, c: await creds({ status: "connected", fetch, ...over }) };
  }

  it("preview is kind other with the per-issue category and the external group", async () => {
    const { c } = await editCreds();
    const t = toolByName(atlassianTools(deps(c)), "jira_edit_summary");
    expect(t.requiresApproval).toBe(true);
    expect(t.category).toBe("ATLASSIAN");
    expect(await t.preview!({ key: "bbo-99", summary: "x" })).toEqual({ kind: "other", category: "ATLASSIAN:BBO-99", external: { group: "ATLASSIAN" } });
    expect(await t.preview!({ key: "not a key", summary: "x" })).toEqual({ kind: "other", category: "ATLASSIAN", external: { group: "ATLASSIAN" } });
  });

  it("replaces the summary: GET the current one, then PUT the plain string; names the old title", async () => {
    const { calls, c } = await editCreds();
    const out = await run(toolByName(atlassianTools(deps(c)), "jira_edit_summary"), { key: "bbo-99", summary: "Renamed title" });
    expect(out).toBe('Summary replaced for BBO-99 (was: "Duplicate records")');
    expect(calls[0]).toMatchObject({ url: GET_URL, method: "GET" });
    const put = calls[1]!;
    expect(put.url).toBe(PUT_URL);
    expect(put.method).toBe("PUT");
    expect(JSON.parse(put.body!)).toEqual({ fields: { summary: "Renamed title" } });
  });

  it("refuses a secret-flagged summary with no network call (D17)", async () => {
    const { calls, c } = await editCreds();
    const ctx: ToolExecCtx = { projectText: () => ({ status: "redacted", text: "x" }) };
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_edit_summary"), { key: "BBO-99", summary: "pw: hunter2" }, ctx)).rejects.toThrow(/secret/);
    expect(calls).toHaveLength(0);
  });

  it("does not retry a 5xx PUT (D12): the GET + first PUT are the only requests", async () => {
    const calls: { method?: string }[] = [];
    const fetch: Fetcher = async (_u, init) => {
      calls.push({ method: init.method });
      return init.method === "PUT" ? { status: 500, headers: {}, body: streamOf(["boom"]) } : { status: 200, headers: {}, body: streamOf([JSON.stringify({ key: "BBO-99", fields: { summary: "old" } })]) };
    };
    const c = await creds({ status: "connected", fetch });
    await expect(run(toolByName(atlassianTools(deps(c)), "jira_edit_summary"), { key: "BBO-99", summary: "x" })).rejects.toThrow(/500|upstream/i);
    expect(calls).toEqual([{ method: "GET" }, { method: "PUT" }]);
  });

  it("surfaces the server error via formatAtlassianError", async () => {
    const fetch: Fetcher = async (_u, init) =>
      init.method === "PUT"
        ? { status: 403, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["You do not have permission to edit this issue."] })]) }
        : { status: 200, headers: {}, body: streamOf([JSON.stringify({ key: "BBO-99", fields: { summary: "old" } })]) };
    const c = await creds({ status: "connected", fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_edit_summary"), { key: "BBO-99", summary: "x" }).catch((x) => x);
    expect(String(e.message)).toContain("No permission to access this Atlassian resource");
    expect(String(e.message)).toContain("You do not have permission to edit this issue.");
  });

  it("surfaces the 404 for a missing issue", async () => {
    const fetch: Fetcher = async () => ({ status: 404, headers: {}, body: streamOf([JSON.stringify({ errorMessages: ["Issue does not exist or you do not have permission to see it."] })]) });
    const c = await creds({ status: "connected", fetch });
    const e = await run(toolByName(atlassianTools(deps(c)), "jira_edit_summary"), { key: "NOPE-1", summary: "x" }).catch((x) => x);
    expect(String(e.message)).toMatch(/not found|permission/i);
  });

  it("rejects an invalid key and an empty summary before any network call", async () => {
    const { calls, c } = await editCreds();
    const t = toolByName(atlassianTools(deps(c)), "jira_edit_summary");
    await expect(run(t, { key: "nope", summary: "x" })).rejects.toThrow(/invalid/i);
    await expect(run(t, { key: "BBO-99", summary: "  " })).rejects.toThrow(/non-empty/);
    expect(calls).toHaveLength(0);
  });

  it("connect's connected message names jira_edit_summary", async () => {
    const c = await creds(R({ status: "connected" }));
    const tools = atlassianTools(deps(c, "I've connected it"));
    const out = await run(toolByName(tools, "atlassian_connect"), { reason: "rename BBO-99" });
    expect(out).toContain("jira_edit_summary");
  });
});

describe("projectOutput", () => {
  it("caps long text and marks the truncation", () => {
    const out = projectOutput("x".repeat(20_000));
    expect(out).toContain("[truncated 8000 chars]");
  });

  it("without a projector, returns raw text under the marker", () => {
    expect(projectOutput("hello")).toBe(`${DATA_MARKER}\nhello`);
  });
});
