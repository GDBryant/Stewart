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
    expect(b.store.state.qualTotal).toBe(1);
    expect(b.store.state.qualPending).toEqual(["c1:m1"]);
  });

  it("records a lone result without touching the latch", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
    act(() =>
      b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m1", agent: { passed: true, detail: undefined }, function: { passed: true, detail: undefined } }),
    );
    expect(b.store.state.qualResults["c1:m1"]).toMatchObject({ agent: { passed: true } });
    expect(b.store.state.qualBusy).toBeUndefined();
    expect(b.store.state.qualRemaining).toBeUndefined();
    expect(b.store.state.qualDone).toBeUndefined();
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
    expect(b.store.state.qualPending).toEqual(["c1:m2"]);
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m2", agent: { passed: true }, function: { passed: true } }));
    expect(b.store.state.qualBusy).toBe(false);
    expect(b.store.state.qualRemaining).toBeUndefined();
    expect(b.store.state.qualPending).toBeUndefined();
  });

  it("shows a busy spinner naming the outstanding agents and marks their rows", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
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
    expect(screen.getByText(/Re-qualifying 2 of 2… \(a1, a2\)/)).toBeTruthy();
    expect(screen.getByText("Working…")).toBeTruthy();
    expect(screen.getAllByText("qualifying…")).toHaveLength(2);
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m1", agent: { passed: true }, function: { passed: true } }));
    expect(screen.getByText(/Re-qualifying 1 of 2… \(a2\)/)).toBeTruthy();
    expect(screen.getAllByText("qualifying…")).toHaveLength(1);
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m2", agent: { passed: true }, function: { passed: true } }));
    expect(screen.queryByText(/Re-qualifying/)).toBeNull();
    expect(screen.queryByText("qualifying…")).toBeNull();
  });

  it("shows a success line with the finished agents, cleared by the config reply", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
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
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m1", agent: { passed: true }, function: { passed: true } }));
    const cfgBefore = b.bridge.sent.filter((m) => m.type === "config.get").length;
    act(() => b.bridge.inbound({ type: "setup.qualify.result", channel: "c1", model: "m2", agent: { passed: true }, function: { passed: true } }));
    expect(b.store.state.qualDone).toEqual(["c1:m1", "c1:m2"]);
    expect(screen.getByText("Re-qualified: a1, a2")).toBeTruthy();
    // completion re-requests the config so the bar's success line can clear
    expect(b.bridge.sent.filter((m) => m.type === "config.get").length).toBe(cfgBefore + 1);
    // the config reply (which the completion requests) clears the line and the bar hides again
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
    expect(b.store.state.qualDone).toBeUndefined();
    expect(screen.queryByText(/Re-qualified/)).toBeNull();
  });

  it("ignores duplicate and stray results while a bulk is in flight", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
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
    const res = (channel: string, model: string) => b.bridge.inbound({ type: "setup.qualify.result", channel, model, agent: { passed: true }, function: { passed: true } });
    act(() => res("c1", "m1"));
    act(() => res("c1", "m1")); // duplicate: must not decrement
    expect(b.store.state.qualBusy).toBe(true);
    expect(b.store.state.qualRemaining).toBe(1);
    expect(b.store.state.qualPending).toEqual(["c1:m2"]);
    act(() => res("c1", "m9")); // stray pair not in the bulk: must not decrement
    expect(b.store.state.qualBusy).toBe(true);
    expect(b.store.state.qualRemaining).toBe(1);
    expect(b.store.state.qualDone).toEqual(["c1:m1"]);
    act(() => res("c1", "m2"));
    expect(b.store.state.qualBusy).toBe(false);
    expect(b.store.state.qualDone).toEqual(["c1:m1", "c1:m2"]);
  });

  it("sidecar.ready drops an orphaned bulk latch so the UI is not stuck", () => {
    const b = mk({ channels: [], agents: [], roles: [], skills: [], settings: {} });
    openAgents(b);
    fireEvent.click(screen.getByText("Re-qualify 1 stale agent"));
    expect(b.store.state.qualBusy).toBe(true);
    expect(b.store.state.qualPending).toEqual(["c1:m1"]);
    act(() => b.bridge.inbound({ type: "sidecar.ready" }));
    expect(b.store.state.qualBusy).toBe(false);
    expect(b.store.state.qualPending).toBeUndefined();
    expect(b.store.state.qualRemaining).toBeUndefined();
    expect(b.store.state.qualTotal).toBeUndefined();
    // the button is usable again for a fresh bulk
    expect(screen.getByText("Re-qualify 1 stale agent")).toBeTruthy();
  });
});
