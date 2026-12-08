import { describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import type { ChannelAdapter, ChatEvent } from "@stewart/channels";
import { Core } from "../src/core.js";
import type { ConfigStore } from "@stewart/config";
import { fakeHost } from "@stewart/kernel";

describe("channel.probe catalog info", () => {
  const CHANNELS = "version: 1\nitems:\n  - id: c1\n    type: fake\n";
  function catalogCore(adapter: ChannelAdapter, channelsYaml: string = CHANNELS): Core {
    const core = new Core({
      defaults: { "channels.yaml": channelsYaml },
      userConfig: memStore(),
      projectConfig: async () => memStore(),
      fetcher: async () => { throw new Error("no fetch"); },
      emitEvent: () => {},
    });
    core.channels.register("fake", () => adapter);
    return core;
  }

  function memStore(): ConfigStore {
    const layer: Record<string, string | undefined> = {};
    return { read: async () => ({ ...layer }), write: async (f, y) => { layer[f] = y; } };
  }

  function fakeAdapter(priceList?: Record<string, { inPerMTok: number; outPerMTok: number; contextTokens?: number }>): ChannelAdapter {
    return {
      type: "fake",
      listModels: async () => ["gpt-5-mini"],
      probeCaps: async () => ({}),
      chat: async function* (): AsyncIterable<ChatEvent> {},
      ...(priceList ? { priceList: async () => priceList } : {}),
    };
  }

  it("prefers live provider pricing over the bundled catalog", async () => {
    const core = catalogCore(fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9 } }));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as {
      ok: boolean; catalog?: { inPerMTok: number; outPerMTok: number; source: string; contextTokens?: number };
    };
    // M5 merge, not shadow: catalog window (400000) + family/tier survive; price is live's
    expect(r.catalog?.inPerMTok).toBe(9);
    expect(r.catalog?.outPerMTok).toBe(9);
    expect(r.catalog?.source).toBe("live");
    expect(r.catalog?.contextTokens).toBe(400000);
    expect(r.catalog).toMatchObject({ family: "gpt-5", tier: "mid" });
  });

  it("carries the live contextTokens into the surfaced catalog info", async () => {
    const core = catalogCore(fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9, contextTokens: 128000 } }));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as {
      ok: boolean; catalog?: { inPerMTok: number; outPerMTok: number; contextTokens?: number; source: string };
    };
    // live window (128000) overrides the catalog's 400000
    expect(r.catalog).toMatchObject({ inPerMTok: 9, outPerMTok: 9, contextTokens: 128000, source: "live" });
    expect(r.catalog).toMatchObject({ family: "gpt-5", tier: "mid" });
  });

  it("models.refresh mints a context-only model as unmetered with no price (M5 end to end)", async () => {
    const layer: Record<string, string | undefined> = {};
    const user: ConfigStore = { read: async () => ({ ...layer }), write: async (f, y) => { layer[f] = y; } };
    const adapter: ChannelAdapter = {
      type: "fake",
      listModels: async () => ["mystery-model"],
      probeCaps: async () => ({}),
      chat: async function* (): AsyncIterable<ChatEvent> {},
      priceList: async () => ({ "mystery-model": { contextTokens: 65536 } }),
    };
    const core = new Core({
      defaults: { "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: fake\n    enabled: true\n", "agents.yaml": "version: 1\nitems: []\n" },
      userConfig: user,
      projectConfig: async () => memStore(),
      fetcher: async () => { throw new Error("no fetch"); },
      emitEvent: () => {},
    });
    core.channels.register("fake", () => adapter);
    await core.attachProject("p", fakeHost().host);
    vi.spyOn(core.ctx("p").interaction, "ask").mockImplementation(async () => ({ kind: "answered" as const, value: "Add" }));
    const res = (await core.dispatch("models.refresh", { projectId: "p" })) as { ok: boolean; added?: string[] };
    expect(res.ok).toBe(true);
    const agents = (parseYaml(layer["agents.yaml"] ?? "") as { items?: { model: string; billing?: string; price?: unknown }[] } | null)?.items ?? [];
    const minted = agents.find((a) => a.model === "mystery-model");
    expect(minted).toBeDefined();
    expect(minted?.billing).toBe("unmetered");
    expect(minted?.price).toBeUndefined();
  });

  it("a live entry with a window but no price keeps the catalog price, never a zero (M5)", async () => {
    const core = catalogCore(fakeAdapter({ "gpt-5-mini": { contextTokens: 128000 } }));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as {
      ok: boolean; catalog?: { contextTokens?: number; inPerMTok?: number; outPerMTok?: number; source: string };
    };
    // window from live (128000 over the catalog's 400000), price from the catalog (0.25/2, not 0)
    expect(r.catalog).toMatchObject({ contextTokens: 128000, inPerMTok: 0.25, outPerMTok: 2, source: "catalog 2026-11" });
    expect(r.catalog).toMatchObject({ family: "gpt-5", tier: "mid" });
  });

  it("falls back to the catalog and reports it absent for unknown models", async () => {
    const core = catalogCore(fakeAdapter());
    await core.attachProject("p", fakeHost().host);
    const known = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as {
      ok: boolean; catalog?: { inPerMTok: number; source: string };
    };
    expect(known.catalog?.inPerMTok).toBe(0.25);
    expect(known.catalog?.source).toMatch(/^catalog \d{4}-\d{2}$/);
    const unknown = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "weird-local-1" })) as {
      ok: boolean; catalog?: unknown;
    };
    expect(unknown.catalog).toBeUndefined();
  });

  const modelCaps = async (core: Core): Promise<Record<string, Record<string, unknown>> | undefined> => {
    const cfg = (await core.dispatch("config.get", { projectId: "p" })) as { summary: { channels: { modelCaps?: Record<string, Record<string, unknown>> }[] } };
    return cfg.summary.channels[0].modelCaps;
  };

  it("a probe makes the live window reach the run-path caps (probe caps stay window-free)", async () => {
    const core = catalogCore(fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9, contextTokens: 128000 } }));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as { ok: boolean; caps: Record<string, unknown> };
    expect(r.caps.contextTokens).toBeUndefined();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(128000);
  });

  it("keeps the user-set contextTokens when the live list reports a window", async () => {
    const yaml = "version: 1\nitems:\n  - id: c1\n    type: fake\n    modelCaps:\n      gpt-5-mini:\n        contextTokens: 50000\n";
    const core = catalogCore(fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9, contextTokens: 128000 } }), yaml);
    await core.attachProject("p", fakeHost().host);
    await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" });
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(50000);
  });

  it("a live entry without a window leaves probe caps window-free and the catalog window applies", async () => {
    const core = catalogCore(fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9 } }));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as { ok: boolean; caps: Record<string, unknown> };
    expect(r.caps.contextTokens).toBeUndefined();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(400000);
  });

  const agentYaml = (model: string) => `version: 1\nitems:\n  - id: a1\n    channel: c1\n    model: ${model}\n`;
  const tick = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

  function typedCore(type: string, adapter: ChannelAdapter, channelsYaml?: string, model = "gpt-5-mini"): Core {
    const core = new Core({
      defaults: { "channels.yaml": channelsYaml ?? `version: 1\nitems:\n  - id: c1\n    type: ${type}\n`, "agents.yaml": agentYaml(model) },
      userConfig: memStore(),
      projectConfig: async () => memStore(),
      fetcher: async () => { throw new Error("no fetch"); },
      emitEvent: () => {},
      liveWindows: true,
    });
    core.channels.register(type, () => ({ ...adapter, type }));
    return core;
  }

  it("learns the live window at attach, with no probe, so the run path sees it after a restart", async () => {
    const core = typedCore("fake", fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9, contextTokens: 128000 } }));
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(128000);
  });

  it("an agent's model with no modelCaps entry still gets its window; the user's value still wins", async () => {
    const yaml = "version: 1\nitems:\n  - id: c1\n    type: fake\n    modelCaps:\n      gpt-5-mini:\n        contextTokens: 50000\n";
    const core = typedCore("fake", fakeAdapter({ "gpt-5-mini": { inPerMTok: 9, outPerMTok: 9, contextTokens: 128000 } }), yaml);
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(50000);
  });

  it("falls back to the bundled catalog window when the provider lists none", async () => {
    const core = typedCore("openai", fakeAdapter());
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(400000);
  });

  it("never folds a catalog window into an ollama channel (numCtx is the real window)", async () => {
    const core = typedCore("ollama", fakeAdapter());
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBeUndefined();
  });

  it("a failing price list doesn't break attach; the catalog window stays", async () => {
    const adapter = { ...fakeAdapter(), priceList: async () => { throw new Error("boom"); } };
    const core = typedCore("fake", adapter);
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(400000);
  });

  it("a model unknown to both the list and the catalog gets no invented window", async () => {
    const core = typedCore("fake", fakeAdapter({ other: { inPerMTok: 1, outPerMTok: 1, contextTokens: 9000 } }), undefined, "zz-unknown-model");
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect((await modelCaps(core))?.["zz-unknown-model"]?.contextTokens).toBeUndefined();
  });

  it("without liveWindows nothing is fetched at attach", async () => {
    let calls = 0;
    const adapter = { ...fakeAdapter(), priceList: async () => { calls++; return undefined; } };
    const core = catalogCore(adapter);
    await core.attachProject("p", fakeHost().host);
    await tick();
    expect(calls).toBe(0);
  });

  function windowAdapter(window: number | undefined, calls: number[]): ChannelAdapter {
    return {
      type: "fake",
      listModels: async () => ["gpt-5-mini"],
      probeCaps: async () => ({}),
      chat: async function* (): AsyncIterable<ChatEvent> {},
      probeContextWindow: async () => { calls.push(1); return window; },
    };
  }

  it("a probe folds the declared context window into the probed caps and the run-path caps", async () => {
    const calls: number[] = [];
    const core = catalogCore(windowAdapter(262144, calls));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as { ok: boolean; caps: Record<string, unknown> };
    expect(calls).toHaveLength(1);
    expect(r.caps.contextTokens).toBe(262144);
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(262144);
  });

  it("a user-set contextTokens beats the probe's declared window", async () => {
    const yaml = "version: 1\nitems:\n  - id: c1\n    type: fake\n    modelCaps:\n      gpt-5-mini:\n        contextTokens: 50000\n";
    const calls: number[] = [];
    const core = catalogCore(windowAdapter(262144, calls), yaml);
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as { caps: Record<string, unknown> };
    expect(calls).toHaveLength(0);
    expect(r.caps.contextTokens).toBeUndefined();
    expect((await modelCaps(core))?.["gpt-5-mini"]?.contextTokens).toBe(50000);
  });

  it("no declared window (accepted prompt) leaves the caps window-free; a probe failure is swallowed", async () => {
    const calls: number[] = [];
    const core = catalogCore(windowAdapter(undefined, calls));
    await core.attachProject("p", fakeHost().host);
    const r = (await core.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as { ok: boolean; caps: Record<string, unknown> };
    expect(r.ok).toBe(true);
    expect(r.caps.contextTokens).toBeUndefined();
    const calls2: number[] = [];
    const failing = windowAdapter(undefined, calls2);
    failing.probeContextWindow = async () => { throw new Error("down"); };
    const core2 = catalogCore(failing);
    await core2.attachProject("p", fakeHost().host);
    const r2 = (await core2.dispatch("channel.probe", { projectId: "p", channelId: "c1", model: "gpt-5-mini" })) as { ok: boolean; caps: Record<string, unknown> };
    expect(r2.ok).toBe(true);
    expect(r2.caps.contextTokens).toBeUndefined();
  });
});
