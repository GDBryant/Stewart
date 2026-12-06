import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { App } from "../src/App.js";
import { Store } from "../src/state.js";
import { MockBridge, type ConfigReply } from "../src/bridge.js";

afterEach(cleanup);

function mk(summary: ConfigReply["summary"]) {
  const bridge = new MockBridge();
  const store = new Store(bridge);
  render(<App store={store} />);
  return { bridge, store, reply: (summary: ConfigReply["summary"]) => act(() => bridge.inbound({ type: "config", files: {}, summary, errors: [] })) };
}

const openAgents = (b: { bridge: MockBridge; reply: (s: ConfigReply["summary"]) => void }) => {
  fireEvent.click(screen.getAllByText("Settings")[0]);
  b.reply({
    channels: [{ id: "c1", type: "ollama", enabled: true, modelCaps: { m1: {} } }],
    agents: [{ id: "a1", channel: "c1", model: "m1", effort: "medium" }],
    roles: [],
    skills: [],
    settings: {},
  });
  fireEvent.click(screen.getAllByText("agents").find((n) => n.textContent === "agents")!);
};

const FRESH = { m1: { qualified: { agent: { passed: true, version: 2 } } } };

describe("agents tab: bulk Re-qualify", () => {
  it("is hidden when there is no stale agent", () => {
    const b = mk({
      channels: [{ id: "c1", type: "ollama", enabled: true, modelCaps: FRESH }],
      agents: [{ id: "a1", channel: "c1", model: "m1", effort: "medium" }],
      roles: [],
      skills: [],
      settings: {},
    });
    fireEvent.click(screen.getAllByText("Settings")[0]);
    b.reply({
      channels: [{ id: "c1", type: "ollama", enabled: true, modelCaps: FRESH }],
      agents: [{ id: "a1", channel: "c1", model: "m1", effort: "medium" }],
      roles: [],
      skills: [],
      settings: {},
    });
    fireEvent.click(screen.getAllByText("agents").find((n) => n.textContent === "agents")!);
    expect(screen.queryByText(/Re-qualify \d+ stale/)).toBeNull();
  });

  it("shows the count, posts one setup.qualify per stale pair, and latches", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
    const btn = screen.getByText("Re-qualify 1 stale agent");
    fireEvent.click(btn);
    expect(b.bridge.sent).toContainEqual({ type: "setup.qualify", channel: "c1", model: "m1" });
    expect(b.store.state.qualBusy).toBe(true);
    expect(b.store.state.qualRemaining).toBe(1);
  });

  it("unlatches on the last result and re-requests config", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
    fireEvent.click(screen.getByText("Re-qualify 1 stale agent"));
    const cfgCount = () => b.bridge.sent.filter((m) => m.type === "config.get").length;
    const before = cfgCount();
    act(() =>
      b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m1", agent: { passed: true, detail: undefined }, function: { passed: true, detail: undefined } }),
    );
    expect(b.store.state.qualBusy).toBe(false);
    expect(b.store.state.qualRemaining).toBeUndefined();
    expect(b.bridge.sent.filter((m) => m.type === "config.get").length).toBe(before + 1);
  });

  it("counts down per result for a multi-agent batch", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
    // two stale models on the same channel → two pairs
    b.reply({
      channels: [{ id: "c1", type: "ollama", enabled: true, modelCaps: {} }],
      agents: [
        { id: "a1", channel: "c1", model: "m1", effort: "medium" },
        { id: "a2", channel: "c1", model: "m2", effort: "medium" },
      ],
      roles: [],
      skills: [],
      settings: {},
    });
    fireEvent.click(screen.getByText("Re-qualify 2 stale agents"));
    expect(b.store.state.qualRemaining).toBe(2);
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m1", agent: { passed: true }, function: { passed: true } }));
    expect(b.store.state.qualBusy).toBe(true);
    expect(b.store.state.qualRemaining).toBe(1);
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m2", agent: { passed: true }, function: { passed: true } }));
    expect(b.store.state.qualBusy).toBe(false);
    expect(b.store.state.qualRemaining).toBeUndefined();
  });
});
