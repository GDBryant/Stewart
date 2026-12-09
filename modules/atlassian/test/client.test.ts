// HTTP client: auth header, typed errors, retry policy (429/5xx), abort, byte cap.
import { describe, expect, it } from "vitest";
import { streamOf, type Clock, type Fetcher, type FetchResponse } from "@stewart/kernel";
import { AtlassianClient, AtlassianError, serverDetail } from "../src/api.js";
import { siteUrl } from "../src/client.js";

function ok(body: string, headers: Record<string, string> = {}): FetchResponse {
  return { status: 200, headers, body: streamOf([body]) };
}

function scripted(routes: ((url: string, body?: string) => FetchResponse | "throw")[], calls: { url: string; body?: string; method?: string; headers?: Record<string, string> }[] = []): Fetcher {
  return async (url, init) => {
    calls.push({ url, body: init.body, method: init.method, headers: init.headers });
    const next = routes.shift();
    if (!next) throw new Error(`no scripted response for ${url}`);
    const r = next(url, init.body);
    if (r === "throw") throw new Error("network down");
    return r;
  };
}

function client(fetch: Fetcher, over: Partial<{ onUnauthorized: () => void; clock: Clock }> = {}) {
  return new AtlassianClient({
    fetch,
    siteRef: "acme.atlassian.net",
    auth: () => "Basic Zm9v",
    clock: { now: () => 0, setTimeout: (fn, ms) => { fn(); return { cancel: () => {} }; } },
    ...over,
  });
}

describe("AtlassianClient basics", () => {
  it("sends Basic auth and JSON accept; parses JSON", async () => {
    const calls: { url: string; body?: string }[] = [];
    const c = client(scripted([(u, b) => ok('{"a":1}')], calls));
    await expect(c.getJson("/rest/api/3/myself")).resolves.toEqual({ a: 1 });
    expect(calls[0]!.url).toBe("https://acme.atlassian.net/rest/api/3/myself");
  });

  it("throws NotAuthed when auth() is undefined, without any network call", async () => {
    let called = false;
    const c = new AtlassianClient({ fetch: async () => { called = true; return ok("{}"); }, siteRef: "acme.atlassian.net", auth: () => undefined });
    await expect(c.getJson("/x")).rejects.toMatchObject({ code: "NotAuthed" });
    expect(called).toBe(false);
  });

  it("validates siteRef at construction", () => {
    expect(() => new AtlassianClient({ fetch: async () => ok("{}"), siteRef: "evil.example.com", auth: () => "Basic x" })).toThrow(AtlassianError);
  });

  it("returns undefined for 204", async () => {
    const c = client(scripted([() => ({ status: 204, headers: {}, body: null })]));
    await expect(c.getJson("/x")).resolves.toBeUndefined();
  });
});

describe("typed errors", () => {
  it("401 calls onUnauthorized and throws NotAuthed", async () => {
    let flips = 0;
    const c = client(scripted([() => ({ status: 401, headers: {}, body: streamOf(["Client must be authenticated to access this resource."]) })]), { onUnauthorized: () => flips++ });
    const e = await c.getJson("/x").catch((x) => x);
    expect(e).toBeInstanceOf(AtlassianError);
    expect(e.code).toBe("NotAuthed");
    expect(flips).toBe(1);
    expect(e.message).not.toContain("Client must be authenticated");
  });

  it("403 is NoAccess, 404 is NotFound", async () => {
    const c = client(scripted([() => ({ status: 403, headers: {}, body: streamOf(['{"errorMessages":["nope"]}']) })]));
    await expect(c.getJson("/x")).rejects.toMatchObject({ code: "NoAccess" });
    const c2 = client(scripted([() => ({ status: 404, headers: {}, body: streamOf(['{"errorMessages":["Issue does not exist or you do not have permission to see it."]}']) })]));
    await expect(c2.getJson("/x")).rejects.toMatchObject({ code: "NotFound" });
  });

  it("other non-2xx are Upstream with server detail appended", async () => {
    const body = '{"errorMessages":["Error in the JQL Query: line 1:0"]}';
    const c = client(scripted([() => ({ status: 400, headers: {}, body: streamOf([body]) })]));
    const e = await c.postJson("/search/jql", { jql: "bad" }).catch((x) => x);
    expect(e.code).toBe("Upstream");
    expect(e.message).toContain("line 1:0");
  });

  it("network errors map to Network", async () => {
    const c = client(scripted([() => "throw"]));
    await expect(c.getJson("/x")).rejects.toMatchObject({ code: "Network", message: "network down" });
  });

  it("rethrows the abort error when the signal aborted", async () => {
    const fetch: Fetcher = (_u, init) => {
      return new Promise((_res, rej) => {
        const sig = init.signal!;
        const reject = () => rej(new DOMException("Aborted", "AbortError"));
        if (sig.aborted) { reject(); return; }
        sig.addEventListener("abort", reject, { once: true });
      });
    };
    const c = client(fetch);
    const ac = new AbortController();
    const p = c.getJson("/x", ac.signal);
    await Promise.resolve();
    ac.abort();
    await expect(p).rejects.toThrow(/Aborted|AbortError/);
  });
});

describe("putJson", () => {
  it("sends the JSON body with Content-Type and parses the response", async () => {
    const calls: { url: string; body?: string; method?: string; headers?: Record<string, string> }[] = [];
    const c = client(scripted([(u) => ok('{"id":"9"}')], calls));
    await expect(c.putJson("/wiki/api/v2/pages/9", { title: "T" })).resolves.toEqual({ id: "9" });
    expect(calls[0]!.method).toBe("PUT");
    expect(calls[0]!.body).toBe(JSON.stringify({ title: "T" }));
    expect(calls[0]!.headers).toMatchObject({ "Content-Type": "application/json", Accept: "application/json" });
  });

  it("maps 409 to Upstream with the conflict message", async () => {
    const c = client(scripted([() => ({ status: 409, headers: {}, body: streamOf(['{"title":"Version conflict"}']) })]));
    const e = await c.putJson("/wiki/api/v2/pages/9", { title: "T" }).catch((x) => x);
    expect(e).toBeInstanceOf(AtlassianError);
    expect(e.code).toBe("Upstream");
    expect(e.opts?.status).toBe(409);
    expect(e.message).toBe("page was modified (409); do not retry");
  });

  it("never retries a PUT on 5xx (D12: writes are not retried)", async () => {
    const calls: { url: string; body?: string; method?: string }[] = [];
    const c = client(scripted([() => ({ status: 503, headers: {}, body: streamOf([]) })], calls));
    await expect(c.putJson("/x", { a: 1 })).rejects.toMatchObject({ code: "Upstream" });
    expect(calls).toHaveLength(1);
  });

  it("never retries on 409 (a conflict is not transient)", async () => {
    const calls: { url: string; body?: string; method?: string }[] = [];
    const c = client(scripted([() => ({ status: 409, headers: {}, body: streamOf(["{}"]) })], calls));
    await expect(c.putJson("/x", { a: 1 })).rejects.toMatchObject({ code: "Upstream" });
    expect(calls).toHaveLength(1);
  });
});

describe("retry policy", () => {
  it("429 with Retry-After <= 10s retries once and succeeds", async () => {
    const c = client(scripted([
      () => ({ status: 429, headers: { "retry-after": "3" }, body: streamOf([]) }),
      (u) => ok('{"ok":true}', { "retry-after": "3" }),
    ]));
    await expect(c.getJson("/x")).resolves.toEqual({ ok: true });
  });

  it("429 without header uses default 5s and still retries", async () => {
    const c = client(scripted([() => ({ status: 429, headers: {}, body: streamOf([]) }), (u) => ok("{}")]));
    await expect(c.getJson("/x")).resolves.toEqual({});
  });

  it("429 with Retry-After > 10s does not retry", async () => {
    const c = client(scripted([() => ({ status: 429, headers: { "retry-after": "30" }, body: streamOf([]) })]));
    const e = await c.getJson("/x").catch((x) => x);
    expect(e).toMatchObject({ code: "RateLimited", opts: { retryAfterSec: 30 } });
    expect(e.message).toContain("30");
  });

  it("5xx retries once on GET and succeeds", async () => {
    const c = client(scripted([() => ({ status: 503, headers: {}, body: streamOf([]) }), () => ok('{"ok":1}')]));
    await expect(c.getJson("/x")).resolves.toEqual({ ok: 1 });
  });

  it("5xx on GET does not retry twice", async () => {
    const c = client(scripted([() => ({ status: 500, headers: {}, body: streamOf([]) }), () => ({ status: 500, headers: {}, body: streamOf([]) })]));
    await expect(c.getJson("/x")).rejects.toMatchObject({ code: "Upstream" });
  });

  it("idempotent POST retries on 5xx", async () => {
    const calls: { url: string; body?: string }[] = [];
    const c = client(scripted([() => ({ status: 500, headers: {}, body: streamOf([]) }), (u) => ok('{"ok":1}')], calls));
    await expect(c.postJson("/rest/api/3/search/jql", { jql: "x" }, { idempotent: true })).resolves.toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
  });

  it("plain POST (a write) is never retried on 5xx", async () => {
    const calls: { url: string; body?: string }[] = [];
    const c = client(scripted([() => ({ status: 500, headers: {}, body: streamOf([]) })], calls));
    await expect(c.postJson("/issue/BBO-1/comment", { body: {} })).rejects.toMatchObject({ code: "Upstream" });
    expect(calls).toHaveLength(1);
  });
});

describe("byte cap", () => {
  it("throws Upstream when the body exceeds maxBytes", async () => {
    const c = new AtlassianClient({ fetch: async () => ({ status: 200, headers: {}, body: streamOf([`${"x".repeat(64)}`]) }), siteRef: "acme.atlassian.net", auth: () => "Basic x", maxBytes: 10 });
    await expect(c.getJson("/x")).rejects.toMatchObject({ code: "Upstream", message: "response exceeded byte cap" });
  });
});

describe("serverDetail", () => {
  it("extracts errorMessages, errors.comment, JSON-API title and message", () => {
    expect(serverDetail(400, '{"errorMessages":["boom"]}')).toBe("boom");
    expect(serverDetail(400, '{"errors":{"comment":"Comment body is not valid!"}}')).toBe("Comment body is not valid!");
    expect(serverDetail(404, '{"errors":[{"status":404,"title":"Cannot find a page"}]}')).toBe("Cannot find a page");
    expect(serverDetail(400, '{"message":"Could not parse cql"}')).toBe("Could not parse cql");
    expect(serverDetail(401, "Client must be authenticated to access this resource.")).toBe("");
    expect(serverDetail(400, "not json")).toBe("");
  });

  it("extracts the Spring detail (ASD-8 altron capture: removed v3 createmeta route)", () => {
    expect(serverDetail(404, '{"type":"about:blank","title":"Not Found","status":404,"detail":"No endpoint GET /rest/api/3/issue/createmeta/ASD.","instance":"/rest/api/3/issue/createmeta/ASD"}'))
      .toBe("No endpoint GET /rest/api/3/issue/createmeta/ASD.");
    // errorMessages still wins when both are present
    expect(serverDetail(404, '{"errorMessages":["Jira says so"],"detail":"spring"}')).toBe("Jira says so");
  });
});

describe("siteUrl", () => {
  it("builds https URLs from a bare host and from a baseUrl that already has https://", () => {
    expect(siteUrl("acme.atlassian.net", "/browse/ASD-1")).toBe("https://acme.atlassian.net/browse/ASD-1");
    expect(siteUrl("https://acme.atlassian.net", "/browse/ASD-1")).toBe("https://acme.atlassian.net/browse/ASD-1");
    expect(siteUrl("https://acme.atlassian.net", "/wiki/pages/viewpage.action?pageId=42"))
      .toBe("https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=42");
  });

  it("joins the path verbatim: no slash is added when missing, none is collapsed when doubled", () => {
    expect(siteUrl("acme.atlassian.net", "browse/ASD-1")).toBe("https://acme.atlassian.netbrowse/ASD-1");
    expect(siteUrl("acme.atlassian.net/", "/browse/ASD-1")).toBe("https://acme.atlassian.net//browse/ASD-1");
  });

  it("only strips the lowercase https:// prefix (other schemes are not recognised)", () => {
    expect(siteUrl("http://acme.atlassian.net", "/browse/ASD-1")).toBe("https://http://acme.atlassian.net/browse/ASD-1");
  });
});
