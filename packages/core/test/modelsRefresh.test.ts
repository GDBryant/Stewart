import { describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { fakeHost, streamOf } from "@stewart/kernel";
import type { ManagedChannel } from "@stewart/channels";
import type { ConfigLayer, ConfigStore } from "@stewart/config";
import { Core } from "../src/core.js";

function memStore(layer: ConfigLayer = {}): { store: ConfigStore; layer: ConfigLayer } {
  return {
    layer,
    store: {
      read: async () => ({ ...layer }),
      write: async (file, yaml) => {
        layer[file] = yaml;
      },
    },
  };
}

const FRESH_QUAL = `qualified:
          agent: { passed: true, at: 1, version: 2 }`;
const CHANNELS_YAML = `version: 1
items:
  - id: c1
    type: ollama
    enabled: true
    modelCaps:
      m1:
        ${FRESH_QUAL}
  - id: c2
    type: ollama
    enabled: true
    modelCaps:
      m9:
        ${FRESH_QUAL}
`;
const AGENTS_YAML = `version: 1
items:
  - id: a1
    channel: c1
    model: m1
  - id: a2
    channel: c2
    model: m9
`;
const ROLES_YAML = `version: 1
items:
  - id: lead
    enabled: true
    agent: a1
    secondary: a2
  - id: helper
    enabled: true
    agent: a2
`;

const mc = (id: string, impl: { list?: () => Promise<string[]>; failOnce?: boolean; caps?: () => Promise<Record<string, unknown>> }): ManagedChannel => {
  let failed = false;
  return {
    cfg: { id, type: "ollama" },
    listModels: async () => {
      if (impl.failOnce && !failed) {
        failed = true;
        throw new Error("conn refused");
      }
      return impl.list ? impl.list() : Promise.reject(new Error("conn refused"));
    },
    priceList: async () => undefined,
    probeCaps: impl.caps ?? (async () => ({})),
  } as unknown as ManagedChannel;
};

interface Rig {
  core: Core;
  layer: ConfigLayer;
  questions: string[];
  answer: (answers: (string | "withdrawn")[]) => void;
}

async function rig(opts: { channels?: ConfigLayer; models?: Record<string, ManagedChannel> } = {}): Promise<Rig> {
  const { store, layer } = memStore({
    "channels.yaml": CHANNELS_YAML,
    "agents.yaml": AGENTS_YAML,
    "roles.yaml": ROLES_YAML,
    ...(opts.channels ?? {}),
  });
  const core = new Core({
    fetcher: async () => {
      throw new Error("no fetch");
    },
    defaults: {},
    userConfig: store,
    projectConfig: async () => memStore().store,
    emitEvent: () => {},
  });
  await core.attachProject("p", fakeHost().host);
  const managed = opts.models ?? { c1: mc("c1", { list: async () => ["m1"] }), c2: mc("c2", {}) };
  vi.spyOn(core.channelService, "get").mockImplementation((id: string) => managed[id]);
  const ctx = core.ctx("p");
  const questions: string[] = [];
  let answers: (string | "withdrawn")[] = [];
  vi.spyOn(ctx.interaction, "ask").mockImplementation(async (prompt) => {
    if (prompt.kind === "question") questions.push(prompt.question);
    const next = answers.shift();
    // A queued reply is an option; the fallback is the keep-safe one.
    return next === undefined || next === "withdrawn" ? { kind: "withdrawn" as const, reason: "cancel" as const } : { kind: "answered" as const, value: next };
  });
  return { core, layer, questions, answer: (a) => (answers = a) };
}

const itemsOf = (layer: ConfigLayer, file: string): Record<string, unknown>[] => ((parseYaml(layer[file] ?? "") as { items?: Record<string, unknown>[] } | null)?.items ?? []);
const refresh = (core: Core) => core.dispatch("models.refresh", { projectId: "p" }) as Promise<{ ok: boolean; error?: string; added?: string[]; removed?: string[]; unreachable?: string[] }>;

const FLOOR_CHANNELS = `version: 1
items:
  - id: c1
    type: ollama
    enabled: true
    modelCaps:
      m1:
        qualified:
          agent: { passed: true, at: 1, version: 2, context: 32000 }
  - id: c2
    type: ollama
    enabled: true
    modelCaps:
      m9:
        ${FRESH_QUAL}
`;

function probeChannel(id: string, text: string, usageIn: number): ManagedChannel {
  const base = mc(id, { list: async () => (id === "c1" ? ["m1"] : ["m9"]) });
  return {
    ...base,
    cfg: { id, type: "ollama", modelCaps: {} },
    probeCaps: async () => ({}),
    chat: async function* () {
      yield { kind: "text", text };
      yield { kind: "done", usage: { in: usageIn, out: 1 } };
    },
  } as unknown as ManagedChannel;
}

describe("models.refresh window re-probe", () => {
  it("asks once, probes floor-window agents and persists the larger window", async () => {
    const r = await rig({ channels: { "channels.yaml": FLOOR_CHANNELS }, models: { c1: probeChannel("c1", "quillfeather", 62000), c2: mc("c2", { list: async () => ["m9"] }) } });
    r.answer(["Re-probe"]);
    const res = (await refresh(r.core)) as { ok: boolean; reprobed?: string[] };
    expect(res).toMatchObject({ ok: true, reprobed: ["a1"] });
    expect(r.questions.filter((q) => q.includes("Re-probe"))).toHaveLength(1);
    const c1 = itemsOf(r.layer, "channels.yaml")[0] as { modelCaps: { m1: { qualified: { agent: { context: number; passed: boolean } } } } };
    expect(c1.modelCaps.m1.qualified.agent).toMatchObject({ context: 64000, passed: true });
  });

  it("leaves the window alone when skipped, when the probe fails, or when no agent is at the floor", async () => {
    const skip = await rig({ channels: { "channels.yaml": FLOOR_CHANNELS }, models: { c1: probeChannel("c1", "quillfeather", 62000), c2: mc("c2", { list: async () => ["m9"] }) } });
    skip.answer(["Skip"]);
    expect(await refresh(skip.core)).toMatchObject({ ok: true, reprobed: [] });
    expect(skip.layer["channels.yaml"]).toBe(FLOOR_CHANNELS);

    const fail = await rig({ channels: { "channels.yaml": FLOOR_CHANNELS }, models: { c1: probeChannel("c1", "quillfeather", 30000), c2: mc("c2", { list: async () => ["m9"] }) } });
    fail.answer(["Re-probe"]);
    expect(await refresh(fail.core)).toMatchObject({ ok: true, reprobed: [] });
    expect(fail.layer["channels.yaml"]).toBe(FLOOR_CHANNELS);

    const none = await rig({ models: { c1: mc("c1", { list: async () => ["m1"] }), c2: mc("c2", { list: async () => ["m9"] }) } });
    expect(await refresh(none.core)).toMatchObject({ ok: true, reprobed: [] });
    expect(none.questions).toHaveLength(0);
  });
});

/** Answer every refresh question with a scripted value (default: the keep-safe "Keep"). */
const mockAsk = (core: Core, answer: (q: string) => string = () => "Keep"): void => {
  vi.spyOn(core.ctx("p").interaction, "ask").mockImplementation(async (prompt) => ({
    kind: "answered" as const,
    value: prompt.kind === "question" ? answer(prompt.question) : "Keep",
  }));
};

/**
 * URL-routed fetcher (parallel `/api/tags` calls per channel can't be scripted positionally):
 * `/api/tags` → the list, `/api/show` → the caps body, anything else → `{}`.
 */
const baseChat = (list: string[], show: string): import("@stewart/kernel").Fetcher => {
  const tags = JSON.stringify({ models: list.map((n) => ({ name: n })) });
  const fetcher: import("@stewart/kernel").Fetcher = async (url) => {
    const body = url.includes("/api/tags") ? tags : url.includes("/api/show") ? show : "{}";
    return { status: 200, headers: {}, body: streamOf([body]) };
  };
  return fetcher;
};

const ollamaLine = (o: { content?: string; tool?: string; args?: Record<string, unknown>; usageIn?: number }) =>
  JSON.stringify({
    message: {
      content: o.content ?? "",
      ...(o.tool ? { tool_calls: [{ function: { name: o.tool, arguments: o.args ?? {} } }] } : {}),
    },
    done: true,
    ...(o.usageIn !== undefined ? { prompt_eval_count: o.usageIn, eval_count: 1 } : {}),
  });

/**
 * Suite fetcher: `/api/tags` → list, `/api/show` → `{}`, `/api/chat` routed by the request body
 * (the agent and function suites run in parallel, so order can't be scripted): a format-constrained
 * request is the function suite, an oversized prompt is the window probe, the rest are agent-suite
 * calls answered in the fixed ReadFile→EditFile→RunTerminal→text order.
 */
function suiteFetcher(list: string[]): { fetcher: import("@stewart/kernel").Fetcher; calls: { url: string; body?: string }[] } {
  const tags = JSON.stringify({ models: list.map((n) => ({ name: n })) });
  let n = 0;
  const calls: { url: string; body?: string }[] = [];
  const fetcher: import("@stewart/kernel").Fetcher = async (url, init) => {
    calls.push({ url, body: init.body });
    if (url.includes("/api/tags")) return { status: 200, headers: {}, body: streamOf([tags]) };
    if (url.includes("/api/show")) return { status: 200, headers: {}, body: streamOf(["{}"]) };
    const body = String(init.body ?? "");
    let line: string;
    // Route by the prompt: the window probe is oversized; the agent suite's prompt names the todo
    // file (the function suite's does not) — the agent tools list embeds the "sum" schema, so a
    // schema check can't tell the two suites apart.
    if (body.length > 80_000) line = ollamaLine({ content: "quillfeather", usageIn: 30_000 });
    else if (body.includes("notes/todo.txt")) {
      // Agent suite: the scripted passing sequence, one tool call per turn.
      const seq: { tool?: string; args?: Record<string, unknown>; content?: string }[] = [
        { tool: "ReadFile", args: { path: "notes/todo.txt" } },
        { tool: "EditFile", args: { path: "notes/todo.txt", old_string: "beta\n", new_string: "beta\ngamma\n" } },
        { tool: "RunTerminal", args: { command: "wc -l notes/todo.txt" } },
        { content: "It printed 3" },
      ];
      const s = seq[Math.min(n++, seq.length - 1)];
      line = ollamaLine(s);
    } else line = ollamaLine({ content: '{"sum":42,"word":"trawets"}' }); // function suite
    return { status: 200, headers: {}, body: streamOf([line]) };
  };
  return { fetcher, calls };
}

describe("models.refresh caps refresh", () => {
  it("probes caps for agent models on reachable channels and folds them into the live config", async () => {
    const fetcher = baseChat(["m1"], JSON.stringify({ capabilities: ["tools", "vision"] }));
    const { store, layer } = memStore({
      "channels.yaml": CHANNELS_YAML,
      "agents.yaml": AGENTS_YAML,
      "roles.yaml": ROLES_YAML,
    });
    const core = new Core({ fetcher, defaults: {}, userConfig: store, projectConfig: async () => memStore().store, emitEvent: () => {} });
    await core.attachProject("p", fakeHost().host);
    mockAsk(core);
    const res = await core.dispatch("models.refresh", { projectId: "p" });
    expect(res).toMatchObject({ ok: true, capsUpdated: ["c1:m1"], requalified: [] });
    const ch = core.ctx("p").config.channels.find((c) => c.id === "c1")!;
    expect(ch.modelCaps.m1).toMatchObject({ tools: "native", vision: true });
    expect(core.probeCache.get("c1:m1")?.caps).toMatchObject({ tools: "native" });
    expect(layer["channels.yaml"]).toBe(CHANNELS_YAML); // probe results stay session-state, not user file
  });

  it("reports no capsUpdated when the probe only confirms what is already recorded", async () => {
    const yaml = `version: 1
items:
  - id: c1
    type: ollama
    enabled: true
    modelCaps:
      m1:
        tools: native
        vision: false
        reasoning: false
        ${FRESH_QUAL}
  - id: c2
    type: ollama
    enabled: true
    modelCaps:
      m9:
        ${FRESH_QUAL}
`;
    const fetcher = baseChat(["m1"], JSON.stringify({ capabilities: ["tools"] }));
    const { store } = memStore({ "channels.yaml": yaml, "agents.yaml": AGENTS_YAML, "roles.yaml": ROLES_YAML });
    const core = new Core({ fetcher, defaults: {}, userConfig: store, projectConfig: async () => memStore().store, emitEvent: () => {} });
    await core.attachProject("p", fakeHost().host);
    mockAsk(core);
    const res = await core.dispatch("models.refresh", { projectId: "p" });
    expect(res).toMatchObject({ ok: true, capsUpdated: [], requalified: [] });
  });

  it("lets user-set modelCaps fields win over probed ones", async () => {
    const yaml = `version: 1
items:
  - id: c1
    type: ollama
    enabled: true
    modelCaps:
      m1:
        tools: none
        ${FRESH_QUAL}
  - id: c2
    type: ollama
    enabled: true
    modelCaps:
      m9:
        ${FRESH_QUAL}
`;
    const fetcher = baseChat(["m1"], JSON.stringify({ capabilities: ["tools", "vision"] }));
    const { store, layer } = memStore({ "channels.yaml": yaml, "agents.yaml": AGENTS_YAML, "roles.yaml": ROLES_YAML });
    const core = new Core({ fetcher, defaults: {}, userConfig: store, projectConfig: async () => memStore().store, emitEvent: () => {} });
    await core.attachProject("p", fakeHost().host);
    mockAsk(core);
    const res = await core.dispatch("models.refresh", { projectId: "p" });
    expect(res).toMatchObject({ ok: true, capsUpdated: ["c1:m1"] }); // vision learned
    const ch = core.ctx("p").config.channels.find((c) => c.id === "c1")!;
    expect(ch.modelCaps.m1.tools).toBe("none");
    expect(ch.modelCaps.m1.vision).toBe(true);
  });
});

const NOQUAL_CHANNELS = `version: 1
items:
  - id: c1
    type: ollama
    enabled: true
  - id: c2
    type: ollama
    enabled: true
    modelCaps:
      m9:
        ${FRESH_QUAL}
`;

describe("models.refresh re-qualify", () => {
  it("offers re-qualification for stale agents, runs the suites and persists the records", async () => {
    const { fetcher, calls } = suiteFetcher(["m1"]);
    const { store, layer } = memStore({ "channels.yaml": NOQUAL_CHANNELS, "agents.yaml": AGENTS_YAML, "roles.yaml": ROLES_YAML });
    const core = new Core({ fetcher, defaults: {}, userConfig: store, projectConfig: async () => memStore().store, emitEvent: () => {} });
    await core.attachProject("p", fakeHost().host);
    const questions: string[] = [];
    vi.spyOn(core.ctx("p").interaction, "ask").mockImplementation(async (prompt) => {
      if (prompt.kind === "question") questions.push(prompt.question);
      return { kind: "answered" as const, value: prompt.kind === "question" && prompt.question.includes("Re-qualify") ? "Re-qualify all" : "Remove agent" };
    });
    const res = await core.dispatch("models.refresh", { projectId: "p" });
    expect(res).toMatchObject({ ok: true, requalified: ["a1"] });
    expect(calls.filter((c) => c.url.includes("/api/chat")).length).toBeGreaterThan(3);
    expect(questions.some((q) => q.includes("Re-qualify 1 agent (a1)"))).toBe(true);
    expect(layer["channels.yaml"]).toContain("qualified:");
    expect(layer["channels.yaml"]).toContain("passed: true");
    const ch = core.ctx("p").config.channels.find((c) => c.id === "c1")!;
    expect(ch.modelCaps.m1?.qualified?.agent?.passed).toBe(true);
    expect(ch.modelCaps.m1?.qualified?.function?.passed).toBe(true);
  });

  it("skips the suites and reports none when the user answers Skip", async () => {
    const { fetcher, calls } = suiteFetcher(["m1"]);
    const { store, layer } = memStore({ "channels.yaml": NOQUAL_CHANNELS, "agents.yaml": AGENTS_YAML, "roles.yaml": ROLES_YAML });
    const core = new Core({ fetcher, defaults: {}, userConfig: store, projectConfig: async () => memStore().store, emitEvent: () => {} });
    await core.attachProject("p", fakeHost().host);
    vi.spyOn(core.ctx("p").interaction, "ask").mockImplementation(async (prompt) => ({
      kind: "answered" as const,
      value: prompt.kind === "question" && prompt.question.includes("Re-qualify") ? "Skip" : "Keep",
    }));
    const res = await core.dispatch("models.refresh", { projectId: "p" });
    expect(res).toMatchObject({ ok: true, requalified: [] });
    expect(calls.filter((c) => c.url.includes("/api/chat"))).toHaveLength(0);
    expect(layer["channels.yaml"]).toBe(NOQUAL_CHANNELS);
  });

  it("asks nothing when every agent already has a fresh passing record", async () => {
    const { fetcher, calls } = suiteFetcher(["m1"]);
    const { store } = memStore({ "channels.yaml": CHANNELS_YAML, "agents.yaml": AGENTS_YAML, "roles.yaml": ROLES_YAML });
    const core = new Core({ fetcher, defaults: {}, userConfig: store, projectConfig: async () => memStore().store, emitEvent: () => {} });
    await core.attachProject("p", fakeHost().host);
    mockAsk(core);
    const res = await core.dispatch("models.refresh", { projectId: "p" });
    expect(res).toMatchObject({ ok: true, requalified: [] });
    expect(calls.filter((c) => c.url.includes("/api/chat"))).toHaveLength(0);
  });
});

describe("models.refresh", () => {
  it("registers an agent for a new model on confirmation", async () => {
    const r = await rig({ models: { c1: mc("c1", { list: async () => ["m1", "m2"] }), c2: mc("c2", {}) } });
    r.answer(["Keep", "Add"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, added: ["c1-m2"], unreachable: ["c2"] });
    const agents = itemsOf(r.layer, "agents.yaml");
    expect(agents.map((a) => a.id)).toEqual(["a1", "a2", "c1-m2"]);
    expect(agents[2]).toMatchObject({ channel: "c1", model: "m2", billing: "free" });
    expect(itemsOf(r.layer, "roles.yaml").find((x) => x.id === "lead")).toMatchObject({ agent: "a1" });
  });

  it("writes nothing when the user keeps everything and no diff exists", async () => {
    const r = await rig();
    r.answer(["Keep"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, added: [], removed: [], unreachable: ["c2"] });
    expect(r.layer["agents.yaml"]).toBe(AGENTS_YAML);
    expect(r.layer["channels.yaml"]).toBe(CHANNELS_YAML);
    expect(r.layer["roles.yaml"]).toBe(ROLES_YAML);
  });

  it("removes a channel and its bound agents, unbinding roles", async () => {
    const r = await rig();
    r.answer(["Remove channel + 1 agent"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, removedChannels: ["c2"], removed: ["a2"] });
    expect(itemsOf(r.layer, "channels.yaml").map((c) => c.id)).toEqual(["c1"]);
    expect(itemsOf(r.layer, "agents.yaml").map((a) => a.id)).toEqual(["a1"]);
    const helper = itemsOf(r.layer, "roles.yaml").find((x) => x.id === "helper")!;
    expect(helper.agent).toBeUndefined();
    expect(itemsOf(r.layer, "roles.yaml").find((x) => x.id === "lead")).toMatchObject({ agent: "a1" });
  });

  it("disables a channel without touching its agents", async () => {
    const r = await rig();
    r.answer(["Disable channel"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, disabledChannels: ["c2"], removed: [] });
    expect(itemsOf(r.layer, "channels.yaml")).toEqual([
      { id: "c1", type: "ollama", enabled: true, modelCaps: { m1: { qualified: { agent: { passed: true, at: 1, version: 2 } } } } },
      { id: "c2", type: "ollama", enabled: false, modelCaps: { m9: { qualified: { agent: { passed: true, at: 1, version: 2 } } } } },
    ]);
    expect(r.layer["agents.yaml"]).toBe(AGENTS_YAML);
  });

  it("retry once joins the normal diff when the channel answers", async () => {
    const r = await rig({ models: { c1: mc("c1", { list: async () => ["m1"] }), c2: mc("c2", { failOnce: true, list: async () => ["m9"] }) } });
    r.answer(["Retry once"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, added: [], removed: [], unreachable: [] });
    expect(r.layer["agents.yaml"]).toBe(AGENTS_YAML);
  });

  it("removes a gone-model agent on confirmation and unbinds its roles", async () => {
    const r = await rig({ models: { c1: mc("c1", { list: async () => ["m3"] }), c2: mc("c2", {}) } });
    r.answer(["Keep", "Skip", "Remove agent"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, removed: ["a1"] });
    expect(itemsOf(r.layer, "agents.yaml").map((a) => a.id)).toEqual(["a2"]);
    const lead = itemsOf(r.layer, "roles.yaml").find((x) => x.id === "lead")!;
    expect(lead.agent).toBe("a2"); // surviving secondary promoted to agent
    expect(lead.secondary).toBeUndefined();
    expect(r.questions.some((q) => q.includes("lead"))).toBe(true);
  });

  it("adds all new agents without per-model questions on Add all", async () => {
    const r = await rig({ models: { c1: mc("c1", { list: async () => ["m1", "m2", "m3"] }), c2: mc("c2", {}) } });
    r.answer(["Keep", "Add all"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true });
    expect((res.added ?? []).sort()).toEqual(["c1-m2", "c1-m3"]);
    expect(r.questions.filter((q) => q.includes("Register an agent"))).toHaveLength(0);
  });

  it("treats withdrawn prompts as keep and writes nothing", async () => {
    const r = await rig({ models: { c1: mc("c1", { list: async () => ["m1", "m2"] }), c2: mc("c2", {}) } });
    r.answer(["withdrawn", "withdrawn"]);
    const res = await refresh(r.core);
    expect(res).toMatchObject({ ok: true, added: [], removed: [] });
    expect(r.layer["agents.yaml"]).toBe(AGENTS_YAML);
  });

  it("rejects a second refresh while one is in flight", async () => {
    const r = await rig();
    const pending: ((v: unknown) => void)[] = [];
    vi.spyOn(r.core.ctx("p").interaction, "ask").mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    );
    const first = refresh(r.core);
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const second = await refresh(r.core);
    expect(second).toMatchObject({ ok: false, error: "models refresh already running" });
    pending[0]({ kind: "withdrawn", reason: "cancel" });
    await first;
  });
});
