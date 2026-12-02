import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { parse } from "yaml";
import type { AgentSummary, ChannelSummary, ConfigReply } from "../src/bridge.js";
import { MockBridge } from "../src/bridge.js";
import { AgentExtra } from "../src/agentExtra.js";
import { Store } from "../src/state.js";

afterEach(cleanup);

const agent: AgentSummary = { id: "a1", channel: "c1", model: "m1" };

function mk(channels: ChannelSummary[], files: Record<string, string | undefined>, probe?: Record<string, unknown>) {
  const bridge = new MockBridge();
  const store = new Store(bridge);
  if (probe) (store.state.probeResults as Record<string, unknown>)["c1:m1"] = probe;
  const reply: { type: "config" } & ConfigReply = {
    type: "config",
    files,
    summary: { channels, agents: [agent], roles: [], skills: [], settings: {} },
    errors: [],
  };
  act(() => bridge.inbound(reply));
  return { bridge, store, ...render(<AgentExtra item={agent} channels={channels} store={store} />) };
}

const lastSet = (bridge: MockBridge, file: string): { yaml: string } | undefined =>
  [...bridge.sent].reverse().find((m) => m.type === "config.set" && m.file === file) as { yaml: string } | undefined;

const item = (yaml: string | undefined) => ((parse(yaml ?? "") as { items: Record<string, unknown>[] }).items[0] ?? {});

describe("agent context window editor", () => {
  it("shows the config-set window with its source", () => {
    mk([{ id: "c1", type: "openai-compatible", enabled: true, modelCaps: { m1: { contextTokens: 44000 } } }], {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n    modelCaps:\n      m1:\n        contextTokens: 44000\n",
    });
    const btn = screen.getByText("44k");
    expect(btn.closest("button")?.getAttribute("title")).toContain("(source: config)");
  });

  it("shows the 32k default when no window is known", () => {
    mk([{ id: "c1", type: "openai-compatible", enabled: true }], {});
    expect(screen.getByText("33k").closest("button")?.getAttribute("title")).toContain("(source: default)");
  });

  it("saves a new context value into channels.yaml", () => {
    const { bridge } = mk([{ id: "c1", type: "openai-compatible", enabled: true }], {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n",
    });
    fireEvent.click(screen.getByText("33k"));
    fireEvent.change(screen.getByLabelText("context tokens"), { target: { value: "99000" } });
    fireEvent.click(screen.getByText("Save"));
    const yaml = lastSet(bridge, "channels.yaml")?.yaml;
    expect(yaml).toBeTruthy();
    const ch = item(yaml!);
    expect((ch.modelCaps as Record<string, Record<string, unknown>>).m1.contextTokens).toBe(99000);
  });

  it("rejects zero and non-integer values without saving", () => {
    const { bridge } = mk([{ id: "c1", type: "openai-compatible", enabled: true }], {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n",
    });
    fireEvent.click(screen.getByText("33k"));
    const input = screen.getByLabelText("context tokens");
    for (const bad of ["0", "1.5"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(screen.getByText("Save"));
      expect(screen.getByText("token count must be a whole number above 0")).toBeTruthy();
      expect(lastSet(bridge, "channels.yaml")).toBeUndefined();
    }
  });

  it("clears the value but keeps sibling caps", () => {
    const { bridge } = mk([{ id: "c1", type: "openai-compatible", enabled: true, modelCaps: { m1: { contextTokens: 44000, vision: true } } }], {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n    modelCaps:\n      m1:\n        contextTokens: 44000\n        vision: true\n",
    });
    fireEvent.click(screen.getByText("44k"));
    fireEvent.click(screen.getByText("Clear"));
    const m1 = (item(lastSet(bridge, "channels.yaml")?.yaml!).modelCaps as Record<string, Record<string, unknown>>).m1;
    expect(m1).toEqual({ vision: true });
  });

  it("clearing the last cap drops the empty modelCaps map", () => {
    const { bridge } = mk([{ id: "c1", type: "openai-compatible", enabled: true, modelCaps: { m1: { contextTokens: 44000 } } }], {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n    modelCaps:\n      m1:\n        contextTokens: 44000\n",
    });
    fireEvent.click(screen.getByText("44k"));
    fireEvent.click(screen.getByText("Clear"));
    expect(item(lastSet(bridge, "channels.yaml")?.yaml!)).not.toHaveProperty("modelCaps");
  });

  it("reports an error when channels.yaml is not loaded", () => {
    const { bridge } = mk([{ id: "c1", type: "openai-compatible", enabled: true }], {});
    fireEvent.click(screen.getByText("33k"));
    fireEvent.click(screen.getByText("Clear"));
    expect(screen.getByText("channels.yaml is not loaded")).toBeTruthy();
    expect(lastSet(bridge, "channels.yaml")).toBeUndefined();
  });

  const ch = (modelCaps?: Record<string, Record<string, unknown>>): ChannelSummary => ({ id: "c1", type: "openai-compatible", enabled: true, ...(modelCaps ? { modelCaps } : {}) });
  const titleOf = (text: string) => screen.getByText(text).closest("button")?.getAttribute("title") ?? "";

  it("labels a window merged in by the core (not in channels.yaml) as resolved, not config", () => {
    mk([ch({ m1: { contextTokens: 128000 } })], { "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n" });
    expect(titleOf("128k")).toContain("(source: resolved)");
  });

  it("the user's channels.yaml value beats a different merged/probed value", () => {
    mk([ch({ m1: { contextTokens: 128000 } })], {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: openai-compatible\n    modelCaps:\n      m1:\n        contextTokens: 64000\n",
    });
    expect(titleOf("64k")).toContain("(source: config)");
  });

  it("labels the source from the probe reply: probe caps, live list, bundled catalog", () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ ok: true, caps: { contextTokens: 100000 }, catalog: { contextTokens: 200000, source: "live" } }, "100k", "probe"],
      [{ ok: true, caps: {}, catalog: { contextTokens: 200000, source: "live" } }, "200k", "live"],
      [{ ok: true, caps: {}, catalog: { contextTokens: 400000, source: "catalog 2026-01" } }, "400k", "catalog"],
    ];
    for (const [probe, text, source] of cases) {
      cleanup();
      mk([ch()], {}, probe);
      expect(titleOf(text)).toContain(`(source: ${source})`);
    }
  });

  it("keeps comments and unrelated keys when saving", () => {
    const { bridge } = mk([ch()], {
      "channels.yaml": "# my channels\nversion: 1\nitems:\n  # primary\n  - id: c1\n    type: openai-compatible\n    baseUrl: http://x\n",
    });
    fireEvent.click(screen.getByText("33k"));
    fireEvent.change(screen.getByLabelText("context tokens"), { target: { value: "99000" } });
    fireEvent.click(screen.getByText("Save"));
    const yaml = lastSet(bridge, "channels.yaml")!.yaml;
    expect(yaml).toContain("# my channels");
    expect(yaml).toContain("# primary");
    expect(yaml).toContain("baseUrl: http://x");
    expect(yaml).toContain("contextTokens: 99000");
  });
});
