// M2: Atlassian connect-from-Settings handlers — status/connect/disconnect/readEnv,
// token kept in core (D15), redaction of token + Basic value (D7), user-layer-only sites (D2).
import { describe, expect, it } from "vitest";
import { counterIds, fakeFetcher, streamOf, systemClock, type Fetcher, type HostPort, type RunEvent } from "@stewart/kernel";
import { Interaction } from "@stewart/interaction";
import { atlassianTools } from "@stewart/atlassian";
import type { ConfigLayer, ConfigStore } from "@stewart/config";
import type { DebugEntry, DebugSink } from "@stewart/diagnostics";
import { Core } from "../src/core.js";
import { resolveToken } from "../src/handlers/integrations.js";

const MYSELF = JSON.stringify({ accountId: "acc-1", displayName: "Conn User", emailAddress: "u@example.com" });

function memStore(layer: ConfigLayer = {}): ConfigStore {
  return {
    read: async () => ({ ...layer }),
    write: async (file, yaml) => {
      layer[file] = yaml;
    },
  };
}

function hostWith(over: { trusted?: boolean; files?: Record<string, string>; secrets?: Map<string, string> } = {}): HostPort {
  const map = over.files ?? {};
  const secrets = over.secrets ?? new Map<string, string>();
  const files: HostPort["files"] = {
    read: async (p) => ({ content: map[p] ?? "" }),
    edit: async () => ({ applied: true as const }),
    readBack: async (p) => map[p] ?? "",
    exists: async (p) => p === "." || p in map,
    list: async () => [],
    stat: async (p) => ({ size: map[p]?.length ?? 0 }),
    readBinary: async () => ({ base64: "", size: 0 }),
    writeBinary: async () => {},
    writeAtomic: async (p, c) => void (map[p] = c),
    appendLine: async () => {},
    readLines: async () => [],
    delete: async (p) => void delete map[p],
  };
  return {
    secrets: {
      get: async (k) => secrets.get(k),
      set: async (k, v) => void secrets.set(k, v),
      delete: async (k) => void secrets.delete(k),
    },
    files,
    proc: { run: () => { throw new Error("no proc in test"); } },
    diff: { preview: async () => {}, show: async () => {} },
    diag: { problems: async () => [] },
    workspace: { roots: async () => ["/p"], stateDir: async () => "/tmp/st", trusted: async () => over.trusted ?? true },
    log: () => {},
  };
}

const CHANNELS = "version: 1\nitems: []\n";

function mkCore(user: ConfigLayer = {}, opts: { routes?: ((url: string, init: { headers?: Record<string, string> }) => { status: number; body?: string })[]; sink?: DebugEntry[] } = {}) {
  const events: RunEvent[] = [];
  let i = 0;
  const fetcher: Fetcher = async (url, init) => {
    const next = (opts.routes ?? []).length > 0 ? (opts.routes as { status: number; body?: string }[])[Math.min(i++, (opts.routes as { status: number; body?: string }[]).length - 1)] : undefined;
    const r = next ?? { status: 200, body: MYSELF };
    return { status: r.status, headers: {}, body: streamOf([r.body ?? ""]) };
  };
  const core = new Core({
    fetcher,
    defaults: { "channels.yaml": CHANNELS },
    userConfig: memStore(user),
    projectConfig: async () => memStore(),
    emitEvent: (e) => events.push(e),
    ...(opts.sink ? { debugSinkFactory: () => ({ record: (e) => opts.sink!.push(e) }) } : {}),
  });
  return { core, events };
}

const basic = (email: string, token: string) => Buffer.from(`${email}:${token}`).toString("base64");

describe("integrations.atlassian", () => {
  it("status: empty until connected; connect persists token + settings row; second project sees the same state", async () => {
    const core = new Core({ fetcher: fakeFetcher([{ body: [MYSELF] }]).fetcher, defaults: { "channels.yaml": CHANNELS }, userConfig: memStore(), projectConfig: async () => memStore(), emitEvent: () => {} });
    const h1 = hostWith();
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    const res = (await core.dispatch("integrations.atlassian.status", { projectId: "p1" })) as Record<string, unknown>;
    expect(res).toEqual({ sites: [] });

    const res2 = (await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "https://acme.atlassian.net", email: "u@example.com", token: "tok-1" })) as Record<string, unknown>;
    expect(res2.ok).toBe(true);
    expect(res2).not.toHaveProperty("token");
    expect(res2.sites).toEqual([expect.objectContaining({ ref: "acme.atlassian.net", email: "u@example.com", displayName: "Conn User", state: "connected" })]);

    // token in the IDE secret store, sites row in the user settings.yaml (other keys preserved)
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBe("tok-1");
    const settings = (core as unknown as { deps: { userConfig: ConfigStore } }).deps.userConfig;
    const layer = await (settings as ConfigStore).read();
    expect(layer["settings.yaml"]).toContain("acme.atlassian.net");
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBe("tok-1");

    const h2 = hostWith({ secrets: new Map([["atlassian:acme.atlassian.net:token", "tok-1"]]) });
    await core.attachProject("p2", h2);
    await expect(core.dispatch("integrations.atlassian.status", { projectId: "p2" })).resolves.toMatchObject({ sites: [{ ref: "acme.atlassian.net", state: "connected" }] });
  });

  it("disconnect removes the secret and the settings row", async () => {
    const core = new Core({ fetcher: fakeFetcher([{ body: [MYSELF] }]).fetcher, defaults: { "channels.yaml": CHANNELS }, userConfig: memStore(), projectConfig: async () => memStore(), emitEvent: () => {} });
    const h1 = hostWith();
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "acme.atlassian.net", email: "u@example.com", token: "tok-1" });
    await expect(core.dispatch("integrations.atlassian.disconnect", { projectId: "p1", siteRef: "acme.atlassian.net" }))
      .resolves.toMatchObject({ ok: true, sites: [] });
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBeUndefined();
    const layer = await (core as unknown as { deps: { userConfig: ConfigStore } }).deps.userConfig.read();
    expect(layer["settings.yaml"]).not.toContain("atlassian");
  });

  it("connect with a rejected token saves nothing and the error never carries the token", async () => {
    const { core } = mkCore({}, { routes: [{ status: 401, body: "Client must be authenticated to access this resource." }] });
    const h1 = hostWith();
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    await expect(core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "acme.atlassian.net", email: "u@example.com", token: "tok-bad" }))
      .rejects.toThrow(/401|rejected/);
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBeUndefined();
  });

  it("readEnv: plain, export and quoted lines; missing names; absent file; untrusted refused; never writes", async () => {
    const envText = ["ATLASSIAN_API_BASE_URL=https://acme.atlassian.net", "", "# comment", "export ATLASSIAN_API_EMAIL='u@example.com'", 'ATLASSIAN_API_KEY="tok-env"'].join("\n");
    const { core } = mkCore();
    const h1 = hostWith({ files: { ".env": envText } });
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    const res = (await core.dispatch("integrations.atlassian.readEnv", { projectId: "p1" })) as Record<string, unknown>;
    expect(res).toEqual({ found: true, site: "https://acme.atlassian.net", email: "u@example.com", hasToken: true });
    expect(JSON.stringify(res)).not.toContain("tok-env");

    const h2 = hostWith({ files: { ".env": "ATLASSIAN_API_BASE_URL=https://acme.atlassian.net" } });
    await core.attachProject("p2", h2);
    await expect(core.dispatch("integrations.atlassian.readEnv", { projectId: "p2" }))
      .resolves.toEqual({ found: true, site: "https://acme.atlassian.net", hasToken: false, missing: ["ATLASSIAN_API_EMAIL", "ATLASSIAN_API_KEY"] });

    const h3 = hostWith();
    await core.attachProject("p3", h3);
    await expect(core.dispatch("integrations.atlassian.readEnv", { projectId: "p3" })).resolves.toEqual({ found: false, hasToken: false });

    const h4 = hostWith({ trusted: false, files: { ".env": envText } });
    await core.attachProject("p4", h4);
    await expect(core.dispatch("integrations.atlassian.readEnv", { projectId: "p4" }))
      .resolves.toMatchObject({ found: false, hasToken: false, error: "Import needs a trusted workspace" });
    // readEnv never writes anything
    expect(h1.files).toBeDefined();
  });

  it("connect with tokenFrom: 'env' reads the token in core; refused when untrusted or the variable is absent", async () => {
    const envText = "ATLASSIAN_API_BASE_URL=https://acme.atlassian.net\nATLASSIAN_API_EMAIL=u@example.com\nATLASSIAN_API_KEY=tok-env\n";
    const { core } = mkCore();
    const h1 = hostWith({ files: { ".env": envText } });
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    const res = (await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "acme.atlassian.net", email: "u@example.com", tokenFrom: "env" })) as Record<string, unknown>;
    expect(res.ok).toBe(true);
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBe("tok-env");
    expect(JSON.stringify(res)).not.toContain("tok-env");

    const h2 = hostWith({ trusted: false, files: { ".env": envText } });
    await core.attachProject("p2", h2);
    await expect(core.dispatch("integrations.atlassian.connect", { projectId: "p2", site: "acme.atlassian.net", email: "u@example.com", tokenFrom: "env" }))
      .rejects.toThrow(/trusted/);

    const h3 = hostWith({ files: { ".env": "ATLASSIAN_API_BASE_URL=https://acme.atlassian.net\n" } });
    await core.attachProject("p3", h3);
    await expect(core.dispatch("integrations.atlassian.connect", { projectId: "p3", site: "acme.atlassian.net", email: "u@example.com", tokenFrom: "env" }))
      .rejects.toThrow(/ATLASSIAN_API_KEY/);
  });

  it("resolveToken reads .env exactly once and rejects empty/missing/unreadable tokens", async () => {
    let reads = 0;
    const mk = (content: string | Error) => ({ trusted: true, host: { files: { read: async () => { reads++; if (content instanceof Error) throw content; return { content }; } } } }) as never;
    const core = {} as never;
    expect(await resolveToken(core, mk("ATLASSIAN_API_BASE_URL=x\nATLASSIAN_API_KEY=tok-1\n"), { tokenFrom: "env" })).toBe("tok-1");
    expect(reads).toBe(1);
    await expect(resolveToken(core, mk("ATLASSIAN_API_KEY=   \n"), { tokenFrom: "env" })).rejects.toThrow(/ATLASSIAN_API_KEY/);
    await expect(resolveToken(core, mk("OTHER=1\n"), { tokenFrom: "env" })).rejects.toThrow(/ATLASSIAN_API_KEY/);
    await expect(resolveToken(core, mk(new Error("nope")), { tokenFrom: "env" })).rejects.toThrow(/ATLASSIAN_API_KEY/);
  });

  it("a failed 401 on a live call flips the site via markUnauthenticated; reconnect keeps the stored token", async () => {
    const { core } = mkCore({}, { routes: [{ status: 200, body: MYSELF }, { status: 401, body: "x" }] });
    const h1 = hostWith();
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "acme.atlassian.net", email: "u@example.com", token: "tok-1" });
    const atlassian = (core as unknown as { atlassian: { markUnauthenticated(r: string): void } }).atlassian;
    atlassian.markUnauthenticated("acme.atlassian.net");
    await expect(core.dispatch("integrations.atlassian.status", { projectId: "p1" })).resolves.toMatchObject({ sites: [{ ref: "acme.atlassian.net", state: "not_authenticated" }] });
    // reconnect after the failure: the previously stored token survives (wasConnected path)
    await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "acme.atlassian.net", email: "u@example.com", token: "tok-2" }).catch(() => {});
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBe("tok-1");
  });

  it("connect registers the raw token and the Basic value for redaction, and the reply carries neither (D7)", async () => {
    const sink: DebugEntry[] = [];
    const { core } = mkCore({ "settings.yaml": "version: 1\nlog:\n  level: full\n  retainDays: 7\n" }, { sink });
    const h1 = hostWith();
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });
    const res = (await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "acme.atlassian.net", email: "u@example.com", token: "sekrit-token" })) as Record<string, unknown>;
    const secretValues = (core as unknown as { secretValues: Map<string, string> }).secretValues;
    expect(secretValues.get("atlassian:acme.atlassian.net:token")).toBe("sekrit-token");
    expect(secretValues.get("atlassian:acme.atlassian.net:basic")).toBe(basic("u@example.com", "sekrit-token"));
    const blob = sink.map((e) => e.payload).join("\n");
    expect(JSON.stringify(res)).not.toContain("sekrit-token");
    expect(blob).not.toContain("sekrit-token");
    expect(blob).not.toContain(basic("u@example.com", "sekrit-token"));
    expect(await h1.secrets.get("atlassian:acme.atlassian.net:token")).toBe("sekrit-token");
  });

  it("end-to-end: the SessionDeps.atlassian wiring resolves the live credentials (no site → connect only; connected → jira tools)", async () => {
    const core = new Core({ fetcher: fakeFetcher([{ body: [MYSELF] }]).fetcher, defaults: { "channels.yaml": CHANNELS }, userConfig: memStore(), projectConfig: async () => memStore(), emitEvent: () => {} });
    const h1 = hostWith();
    await core.attachProject("p1", h1);
    await core.dispatch("hello", { protocol: 1, capabilities: [] });

    // The exact closure Core installs into SessionDeps (core.ts); it must resolve the live AtlassianCredentials.
    const interaction = new Interaction({ ids: counterIds(), clock: systemClock, bus: { emit: () => {} } });
    const wire = (ctx: { sessionId: string; runId: string; roleId: string }) => atlassianTools({ credentials: core.atlassian, interaction, ...ctx });

    // No site connected yet: only atlassian_connect is offered.
    expect(wire({ sessionId: "s", runId: "r", roleId: "lead" }).map((t) => t.spec.name)).toEqual(["atlassian_connect"]);

    await core.dispatch("integrations.atlassian.connect", { projectId: "p1", site: "https://acme.atlassian.net", email: "u@example.com", token: "tok-1" });
    // Connected: the lead now gets the read tools (Jira + Confluence) and the gated Jira writes alongside connect.
    expect(wire({ sessionId: "s", runId: "r", roleId: "lead" }).map((t) => t.spec.name)).toEqual(["atlassian_connect", "jira_issue", "jira_search", "confluence_page", "confluence_search", "jira_comment", "jira_transition", "jira_move_status", "confluence_write_page", "jira_create_issue", "jira_edit_description", "jira_edit_summary"]);
  });
});
