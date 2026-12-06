import { describe, expect, it } from "vitest";
import { MockBridge, type Inbound } from "../src/bridge.js";
import { Store } from "../src/state.js";

type Reply = Exclude<Inbound, { type: "event" }>;

const configSummary = { channels: [], agents: [], roles: [], skills: [], settings: {} };
const smoke = { status: "done" as const, runId: 3, ranking: false, items: [], counts: { queued: 0, running: 0, green: 0, orange: 0, red: 0, skipped: 0 }, green: [] };

const cases = {
  config: [
    { type: "config", files: { "channels.yaml": "c: 1" }, summary: configSummary, errors: ["bad yaml"], secrets: { "c#key": true } },
    (s, b) => {
      expect(s.state.config?.files).toEqual({ "channels.yaml": "c: 1" });
      expect(s.state.config?.secrets).toEqual({ "c#key": true });
      b.inbound({ type: "error", message: "boom" });
      expect(s.state.lastError).toBe("boom");
      b.inbound({ type: "config", files: {}, summary: configSummary, errors: [] });
      expect(s.state.lastError).toBeUndefined();
    },
  ],
  "channel.test.result": [
    { type: "channel.test.result", channelId: "c", ok: true, models: ["m1", "m2"] },
    (s) => {
      expect(s.state.channelTest["c"]).toEqual({ ok: true, models: ["m1", "m2"] });
    },
  ],
  "models.refresh.result": [
    { type: "models.refresh.result", ok: true, added: ["a1"], reprobed: ["m1"] },
    (s, b) => {
      expect(s.state.refreshBusy).toBe(false);
      expect(s.state.refreshSummary).toBe("models refresh: +1 agent, 1 larger window");
      expect(b.sent).toContainEqual({ type: "config.get" });
    },
  ],
  "channel.probe.result": [
    { type: "channel.probe.result", channelId: "c", model: "m", ok: true, cached: true, probedAt: 5, caps: { context: 1 } },
    (s) => {
      expect(s.state.probeResults["c:m"]).toMatchObject({ ok: true, cached: true, probedAt: 5 });
    },
  ],
  "history.sessions": [
    { type: "history.sessions", sessions: [{ sessionId: "s1", title: "one", savedAt: 7, messageCount: 4 }] },
    (s) => {
      expect(s.state.sessions).toEqual([{ sessionId: "s1", title: "one", savedAt: 7, messageCount: 4 }]);
    },
  ],
  "slash.commands": [
    { type: "slash.commands", commands: [{ name: "help", argHint: "", description: "list" }] },
    (s) => {
      expect(s.state.slashCommands).toEqual([{ name: "help", argHint: "", description: "list" }]);
    },
  ],
  "history.messages": [
    { type: "history.messages", sessionId: "s1", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "yo", toolCalls: [{ id: "t1", name: "ReadFile", arguments: {} }] }] },
    (s) => {
      expect(s.state.sessionId).toBe("s1");
      expect(s.state.view).toBe("chat");
      expect(s.state.items).toHaveLength(2);
      expect(s.state.items[0]).toMatchObject({ role: "user", text: "hi" });
      expect(s.state.items[1]).toMatchObject({ role: "assistant", text: "yo" });
      expect(s.state.items[1].activity[0]).toMatchObject({ kind: "tool", text: "ReadFile" });
    },
  ],
  "chat.send.result": [
    { type: "chat.send.result", ok: true, runId: "r1", sessionId: "s1" },
    (s, b) => {
      expect(b.sent).toEqual([]);
      expect(s.state.items).toEqual([]);
    },
  ],
  "chat.steer.result": [
    { type: "chat.steer.result", ok: true },
    (s, b) => {
      expect(b.sent).toEqual([]);
      expect(s.state.items).toEqual([]);
    },
  ],
  insertText: [
    { type: "insertText", text: "hello" },
    (s) => {
      expect(s.state.composerInsert).toEqual({ text: "hello", seq: 1 });
    },
  ],
  "permissions.bypass.result": [
    { type: "permissions.bypass.result", on: true },
    (s) => {
      expect(s.state.bypass).toBe(true);
    },
  ],
  ready: [
    { type: "ready" },
    (s, b) => {
      expect(b.sent).toEqual([]);
      expect(s.state.items).toEqual([]);
    },
  ],
  "sidecar.ready": [
    { type: "sidecar.ready" },
    (s, b) => {
      expect(b.sent).toEqual([{ type: "ready" }, { type: "permissions.bypass" }, { type: "slash.list" }, { type: "config.get" }]);
      b.inbound({ type: "event", ev: { kind: "run.started", runId: "r1", title: "x" } as never });
      b.inbound({ type: "event", ev: { kind: "ask_user", runId: "r1", questionId: "q1", question: "pick?" } as never });
      b.inbound({ type: "event", ev: { kind: "approval.request", runId: "r1", approvalId: "a1", tool: "t", args: {}, category: "READ" } as never });
      s.refreshModels();
      b.inbound({ type: "sidecar.ready" });
      expect(s.state.questions).toEqual([]);
      expect(s.state.approvals).toEqual([]);
      expect(s.state.refreshBusy).toBe(false);
      expect(s.state.busyRunId).toBeUndefined();
      expect(s.state.items.length).toBeGreaterThan(0);
    },
  ],
  "setup.recommend.result": [
    { type: "setup.recommend.result", ok: true, assignments: [{ role: "lead", channel: "c", model: "m" }], researcher: { channel: "c", model: "m" }, unfilled: [{ role: "auditor", reason: "none" }], dropped: ["d"] },
    (s) => {
      expect(s.state.recommendBusy).toBe(false);
      expect(s.state.recommendError).toBeUndefined();
      expect(s.state.recommendation).toEqual({
        assignments: [{ role: "lead", channel: "c", model: "m" }],
        researcher: { channel: "c", model: "m" },
        unfilled: [{ role: "auditor", reason: "none" }],
        dropped: ["d"],
      });
    },
  ],
  "setup.probe.result": [
    { type: "setup.probe.result", ...smoke },
    (s) => {
      expect(s.state.smoke).toEqual(smoke);
    },
  ],
  "setup.session.result": [
    { type: "setup.session.result", phase: "channels" },
    (s) => {
      expect(s.state.setupPhase).toBe("channels");
    },
  ],
  "setup.session.addChannel.result": [
    { type: "setup.session.addChannel.result", ok: false, error: "nope" },
    (s, b) => {
      expect(s.state.setupChannelError).toBe("nope");
      expect(b.sent).toContainEqual({ type: "config.get" });
    },
  ],
  "setup.session.removeChannel.result": [
    { type: "setup.session.removeChannel.result", ok: false, error: "nope" },
    (s, b) => {
      expect(s.state.setupChannelError).toBe("nope");
      expect(b.sent).toContainEqual({ type: "config.get" });
    },
  ],
  "setup.review.result": [
    { type: "setup.review.result", token: "tok1" },
    (s, b) => {
      expect(b.sent).toContainEqual({ type: "setup.approve", token: "tok1" });
    },
  ],
  "setup.approve.result": [
    { type: "setup.approve.result", ok: true },
    (s, b) => {
      expect(s.state.setupSaved).toBe(true);
      expect(b.sent).toContainEqual({ type: "config.get" });
    },
  ],
  "setup.undo.result": [
    { type: "setup.undo.result", ok: false, error: "undo fail" },
    (s, b) => {
      expect(s.state.setupSaved).toBe(false);
      expect(s.state.setupError).toBe("undo fail");
      expect(b.sent).toContainEqual({ type: "config.get" });
    },
  ],
  "setup.qualify.result": [
    { type: "setup.qualify.result", channel: "c", model: "m", agent: { passed: true, detail: "ok" } },
    (s) => {
      expect(s.state.qualResults["c:m"]).toMatchObject({ agent: { passed: true, detail: "ok" } });
    },
  ],
  "integrations.atlassian.status.result": [
    { type: "integrations.atlassian.status.result", sites: [{ ref: "acme.atlassian.net", email: "u@example.com", state: "connected" }] },
    (s) => {
      expect(s.state.atlassianSites).toHaveLength(1);
    },
  ],
  "integrations.atlassian.connect.result": [
    { type: "integrations.atlassian.connect.result", ok: true, sites: [{ ref: "acme.atlassian.net", email: "u@example.com", state: "connected" }] },
    (s) => {
      expect(s.state.atlassianBusy).toBe(false);
      expect(s.state.atlassianSites).toHaveLength(1);
      expect(s.state.atlassianError).toBeUndefined();
    },
  ],
  "integrations.atlassian.disconnect.result": [
    { type: "integrations.atlassian.disconnect.result", ok: true, sites: [] },
    (s) => {
      expect(s.state.atlassianSites).toEqual([]);
    },
  ],
  "integrations.atlassian.readEnv.result": [
    { type: "integrations.atlassian.readEnv.result", found: true, site: "acme.atlassian.net", email: "u@example.com", hasToken: true },
    (s) => {
      expect(s.state.atlassianEnv).toMatchObject({ found: true, hasToken: true });
    },
  ],
  error: [
    { type: "error", message: "oops" },
    (s) => {
      expect(s.state.lastError).toBe("oops");
      expect(s.state.items.at(-1)).toMatchObject({ role: "system", text: "error: oops" });
    },
  ],
} satisfies { [K in Reply["type"]]: [Extract<Reply, { type: K }>, (s: Store, b: MockBridge) => void] };

describe("store replies", () => {
  for (const [type, [m, check]] of Object.entries(cases)) {
    it(type, () => {
      const bridge = new MockBridge();
      const store = new Store(bridge);
      bridge.sent.length = 0;
      bridge.inbound(m as Inbound);
      check(store, bridge);
    });
  }

  it.each(["bogus", "constructor"])("ignores unknown reply %s", (type) => {
    const bridge = new MockBridge();
    const store = new Store(bridge);
    bridge.sent.length = 0;
    const before = store.state;
    bridge.inbound({ type } as Inbound);
    expect(store.state).toBe(before);
    expect(bridge.sent).toEqual([]);
  });
});
