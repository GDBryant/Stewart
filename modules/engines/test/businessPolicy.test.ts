import { describe, expect, it } from "vitest";
import { ManagedChannel, type ChannelAdapter, type ChatEvent, type SpawnedProc, type SpawnFn } from "@stewart/channels";
import type { AgentDef } from "@stewart/config";
import { collect, type ChatMessage } from "@stewart/kernel";
import { ToolRegistry } from "@stewart/tools";
import type { ApproveFn } from "@stewart/permissions";
import { claudeCodeEngine, nativeLoop, type EngineEvent, type EngineTurn } from "../src/api.js";

const SECRET = "password=hunter2";
const agent = { id: "a", channel: "c", model: "m", effort: "medium" } as AgentDef;

function channel(type: string, sent: ChatMessage[][], replies: ChatEvent[][] = [[{ kind: "text", text: "ok" }, { kind: "done" }]], rules = true): ManagedChannel {
  let i = 0;
  const adapter: ChannelAdapter = {
    type,
    listModels: async () => [],
    probeCaps: async () => ({}),
    chat: async function* (_c, _s, req) {
      sent.push(req.messages);
      for (const ev of replies[Math.min(i++, replies.length - 1)]) yield ev;
    },
  };
  const ch = new ManagedChannel(adapter, { id: "c", type, enabled: true, maxParallel: 1, cliPath: "claude" });
  if (rules) ch.setRules(["passwords", "privacy"]);
  return ch;
}

function turn(ch: ManagedChannel, transcript: ChatMessage[], over: Partial<EngineTurn> = {}): EngineTurn {
  return {
    sessionId: "s", transcript, system: "sys", agent, channel: ch, roleId: "lead", tools: new ToolRegistry([]),
    approve: (async () => ({ kind: "approved" as const })) as ApproveFn, state: {}, cwd: "/p", signal: new AbortController().signal, maxTurns: 3, ...over,
  };
}

const finish = (evs: EngineEvent[]) => evs.find((e) => e.kind === "finished") as Extract<EngineEvent, { kind: "finished" }>;
const notices = (evs: EngineEvent[]) => evs.filter((e) => e.kind === "policy.notice");

function spawnRecorder(): { spawn: SpawnFn; written: string[]; spawned: () => number } {
  const written: string[] = [];
  let n = 0;
  const spawn: SpawnFn = () => {
    n++;
    return { write: (d: string) => void written.push(d), stdout: (async function* () {})(), stderrText: async () => "", done: Promise.resolve({ code: 0 }), kill: async () => {} } as unknown as SpawnedProc;
  };
  return { spawn, written, spawned: () => n };
}

describe("native loop business policy", () => {
  it("redacts a user message line and sends the safe projection", async () => {
    const sent: ChatMessage[][] = [];
    const t = turn(channel("fake", sent), [{ role: "user", content: SECRET }]);
    const evs = await collect(nativeLoop.run(t));
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain("hunter2");
    expect(sent[0]?.[1]).toMatchObject({ content: "[Stewart: secret redacted]" });
    expect(notices(evs)).toMatchObject([{ action: "redacted", where: "user", rule: "passwords" }]);
    expect(finish(evs).reason).toBe("stop");
  });

  it("after redaction the next request goes through", async () => {
    const sent: ChatMessage[][] = [];
    const t = turn(channel("fake", sent), [{ role: "user", content: SECRET }]);
    await collect(nativeLoop.run(t));
    t.transcript.push({ role: "user", content: "hello" });
    const evs = await collect(nativeLoop.run(t));
    expect(finish(evs).reason).toBe("stop");
    expect(sent).toHaveLength(2);
  });

  it("redacts an assistant message and its tool-call arguments", async () => {
    const sent: ChatMessage[][] = [];
    const bad: ChatMessage = { role: "assistant", content: "", toolCalls: [{ id: "1", name: "Echo", arguments: { text: SECRET } }] };
    const t = turn(channel("fake", sent), [{ role: "user", content: "go" }, bad, { role: "tool", toolCallId: "1", content: "echo" }]);
    await collect(nativeLoop.run(t));
    expect(t.transcript[1]).toMatchObject({ role: "assistant", toolCalls: [{ id: "1", arguments: {} }] });
    expect(JSON.stringify(sent)).not.toContain("hunter2");
  });

  it("withholds a tool result, continues, notices once even across requests", async () => {
    const sent: ChatMessage[][] = [];
    const calls: ChatEvent[][] = [[{ kind: "text", text: "a" }, { kind: "done" }]];
    const t = turn(channel("fake", sent, calls), [{ role: "user", content: "read" }, { role: "tool", toolCallId: "9", content: `.env\n${SECRET}` }]);
    const first = await collect(nativeLoop.run(t));
    expect(finish(first).reason).toBe("stop");
    expect(notices(first)).toEqual([{ kind: "policy.notice", channel: "c", rule: "passwords", action: "redacted", where: "tool", msgIndex: 2 }]);
    expect(sent[0]?.[2]).toEqual({ role: "tool", toolCallId: "9", content: ".env\n[Stewart: secret redacted]" });
    expect(t.transcript[1]).toMatchObject({ content: `.env\n${SECRET}` });
    t.transcript.push({ role: "user", content: "more" });
    const second = await collect(nativeLoop.run(t));
    expect(notices(second)).toEqual([]);
    expect(sent[1]?.[2]).toMatchObject({ content: ".env\n[Stewart: secret redacted]" });
  });

  it("withholds a tool result that another engine's tool call would flatten into assistant text", async () => {
    const sent: ChatMessage[][] = [];
    const t = turn(channel("fake", sent), [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "1", name: "Read", arguments: {} }] },
      { role: "tool", toolCallId: "1", content: SECRET },
    ]);
    for (let i = 0; i < 2; i++) {
      const evs = await collect(nativeLoop.run(t));
      expect(finish(evs).reason).toBe("stop");
      expect(notices(evs)).toHaveLength(i === 0 ? 1 : 0);
    }
    expect(JSON.stringify(sent)).not.toContain("hunter2");
    expect(JSON.stringify(sent[0])).toContain("[Stewart: secret redacted]");
    expect(t.transcript[2]).toMatchObject({ content: SECRET });
  });

  it("does nothing when no rule is ticked", async () => {
    const sent: ChatMessage[][] = [];
    const evs = await collect(nativeLoop.run(turn(channel("fake", sent, undefined, false), [{ role: "user", content: SECRET }])));
    expect(finish(evs).reason).toBe("stop");
    expect(notices(evs)).toEqual([]);
    expect(sent[0]?.[1]).toMatchObject({ content: SECRET });
  });
});

describe("claude-code business policy", () => {
  it("blocks a secret in the user line before spawning", async () => {
    const r = spawnRecorder();
    const t = turn(channel("claude-cli", []), [{ role: "user", content: SECRET }]);
    const evs = await collect(claudeCodeEngine({ spawn: r.spawn, env: {} }).run(t));
    expect(r.spawned()).toBe(1);
    expect(r.written.join("")).not.toContain("hunter2");
    expect(r.written.join("")).toContain("[Stewart: secret redacted]");
    expect(notices(evs)).toMatchObject([{ action: "redacted", where: "user", rule: "passwords" }]);
  });

  it("blocks a secret in the system prompt", async () => {
    const r = spawnRecorder();
    const evs = await collect(claudeCodeEngine({ spawn: r.spawn, env: {} }).run(turn(channel("claude-cli", []), [{ role: "user", content: "hi" }], { system: SECRET })));
    expect(r.spawned()).toBe(1);
    expect(notices(evs)).toMatchObject([{ action: "redacted", where: "system", msgIndex: 0 }]);
  });

  it("withholds tool results in the recap and notifies", async () => {
    const r = spawnRecorder();
    const t = turn(channel("claude-cli", []), [{ role: "tool", toolCallId: "1", content: SECRET }, { role: "user", content: "next" }]);
    const evs = await collect(claudeCodeEngine({ spawn: r.spawn, env: {} }).run(t));
    expect(r.spawned()).toBe(1);
    expect(r.written.join("")).toContain("[Stewart: secret redacted]");
    expect(r.written.join("")).not.toContain("hunter2");
    expect(notices(evs)).toMatchObject([{ action: "redacted", where: "tool", msgIndex: 1 }]);
    expect(t.transcript[0]).toMatchObject({ content: SECRET });
  });

  it("ignores hits in messages the CLI already saw", async () => {
    const r = spawnRecorder();
    const t = turn(channel("claude-cli", []), [{ role: "user", content: SECRET }, { role: "assistant", content: "ok" }, { role: "user", content: "next" }], { state: { cliSeen: 2, cliSessionId: "x", cliPasswords: { session: "x", channel: "c" } } });
    const evs = await collect(claudeCodeEngine({ spawn: r.spawn, env: {} }).run(t));
    expect(r.spawned()).toBe(1);
    expect(notices(evs)).toEqual([]);
  });

  it("sends clean text unchanged", async () => {
    const r = spawnRecorder();
    await collect(claudeCodeEngine({ spawn: r.spawn, env: {} }).run(turn(channel("claude-cli", []), [{ role: "user", content: "hello" }])));
    expect(r.written.join("")).toContain("hello");
  });

  it("claudeComplete sends only the redacted input", async () => {
    const r = spawnRecorder();
    const res = await claudeCodeEngine({ spawn: r.spawn, env: {} }).complete({ channel: channel("claude-cli", []), agent, system: "", input: SECRET, schema: { type: "object" }, signal: new AbortController().signal });
    expect(r.spawned()).toBe(1);
    expect(JSON.stringify((res as { error?: string }).error ?? "")).not.toContain("hunter2");
  });
});

describe("function run business policy", () => {
  it("native complete sends only the redacted input", async () => {
    const res = await nativeLoop.complete({ channel: channel("fake", []), agent, system: "sys", input: SECRET, schema: { type: "object" }, signal: new AbortController().signal });
    expect(JSON.stringify(res)).not.toContain("hunter2");
  });
});

describe("claude-code passwords stamp on the CLI context", () => {
  type Run = { lines: unknown[]; stderr?: string };
  const ok = (id: string): Run => ({ lines: [{ type: "system", subtype: "init", session_id: id }, { type: "result", subtype: "success", is_error: false, session_id: id, total_cost_usd: 0, usage: {} }] });
  function scripted(runs: Run[]): { spawn: SpawnFn; calls: { argv: string[]; stdin: string }[] } {
    const calls: { argv: string[]; stdin: string }[] = [];
    const spawn: SpawnFn = (argv) => {
      const r = runs[Math.min(calls.length, runs.length - 1)];
      const call = { argv, stdin: "" };
      calls.push(call);
      const stdout = (async function* () {
        for (const l of r.lines) yield JSON.stringify(l);
      })();
      return { write: (d: string) => void (call.stdin += d), stdout, stderrText: async () => r.stderr ?? "", done: Promise.resolve({ code: 0 }), kill: async () => {} } as unknown as SpawnedProc;
    };
    return { spawn, calls };
  }
  const history: ChatMessage[] = [
    { role: "user", content: "earlier question" },
    { role: "assistant", content: "earlier answer" },
    { role: "tool", toolCallId: "1", content: SECRET },
    { role: "user", content: "next" },
  ];
  const legacy = () => ({ cliSessionId: "old", cliSeen: 3 });
  const go = (ch: ManagedChannel, state: Record<string, unknown>, s: SpawnFn) => {
    const t = turn(ch, history.map((m) => ({ ...m })), { state });
    return { t, done: collect(claudeCodeEngine({ spawn: s, env: {} }).run(t)) };
  };

  it("drops a legacy unstamped context (nonzero cliSeen) when passwords is on: fresh session, sanitized recap", async () => {
    const r = scripted([ok("new-1")]);
    const { t, done } = go(channel("claude-cli", []), legacy(), r.spawn);
    expect(finish(await done).reason).toBe("stop");
    expect(r.calls[0].argv).not.toContain("--resume");
    expect(r.calls[0].stdin).toContain("earlier question");
    expect(r.calls[0].stdin).toContain("Stewart: secret redacted");
    expect(r.calls[0].stdin).not.toContain("hunter2");
    expect(t.state).toMatchObject({ cliSessionId: "new-1", cliSeen: 4, cliPasswords: { session: "new-1", channel: "c" } });
  });

  it("keeps resuming a context stamped for the same session and channel", async () => {
    const r = scripted([ok("old")]);
    const { t, done } = go(channel("claude-cli", []), { ...legacy(), cliPasswords: { session: "old", channel: "c" } }, r.spawn);
    await done;
    expect(r.calls[0].argv[r.calls[0].argv.indexOf("--resume") + 1]).toBe("old");
    expect(r.calls[0].stdin).not.toContain("earlier question");
    expect(t.state.cliPasswords).toEqual({ session: "old", channel: "c" });
  });

  it("drops a context stamped for another channel or another session", async () => {
    for (const stamp of [{ session: "old", channel: "other" }, { session: "gone", channel: "c" }]) {
      const r = scripted([ok("new-2")]);
      const { t, done } = go(channel("claude-cli", []), { ...legacy(), cliPasswords: stamp }, r.spawn);
      await done;
      expect(r.calls[0].argv).not.toContain("--resume");
      expect(r.calls[0].stdin).toContain("earlier question");
      expect(t.state.cliPasswords).toEqual({ session: "new-2", channel: "c" });
    }
  });

  it("leaves the CLI context alone with the rule off and drops any stamp", async () => {
    const r = scripted([ok("old")]);
    const { t, done } = go(channel("claude-cli", [], undefined, false), { ...legacy(), cliPasswords: { session: "old", channel: "c" } }, r.spawn);
    await done;
    expect(r.calls[0].argv[r.calls[0].argv.indexOf("--resume") + 1]).toBe("old");
    expect(r.calls[0].stdin).not.toContain("earlier question");
    expect(t.state.cliPasswords).toBeUndefined();
    expect(t.state.cliSessionId).toBe("old");
  });

  it("clears session, cliSeen and stamp together on a stale-session retry", async () => {
    const stale: Run = { lines: [{ type: "system", subtype: "init", session_id: "old" }], stderr: "No conversation found with session id old" };
    const r = scripted([stale, ok("fresh-1")]);
    const { t, done } = go(channel("claude-cli", []), { ...legacy(), cliPasswords: { session: "old", channel: "c" } }, r.spawn);
    expect(finish(await done).reason).toBe("stop");
    expect(r.calls).toHaveLength(2);
    expect(r.calls[0].argv).toContain("--resume");
    expect(r.calls[1].argv).not.toContain("--resume");
    expect(r.calls[1].stdin).toContain("earlier question");
    expect(t.state.cliPasswords).toEqual({ session: "fresh-1", channel: "c" });
  });
});

