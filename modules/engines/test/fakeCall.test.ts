import { describe, expect, it } from "vitest";
import { ManagedChannel, type ChannelAdapter, type ChatEvent } from "@stewart/channels";
import type { AgentDef } from "@stewart/config";
import { collect } from "@stewart/kernel";
import { ToolRegistry } from "@stewart/tools";
import { nativeLoop, type EngineEvent, type EngineTurn } from "../src/api.js";
import { findFakeCall } from "../src/fakeCall.js";

function fakeChannel(turns: ChatEvent[][], onReq?: (req: unknown) => void): ManagedChannel {
  let i = 0;
  const adapter: ChannelAdapter = {
    type: "fake",
    listModels: async () => ["m"],
    probeCaps: async () => ({}),
    chat: async function* (_cfg, _s, req) {
      onReq?.(req);
      for (const ev of turns[Math.min(i++, turns.length - 1)]) yield ev;
    },
  };
  return new ManagedChannel(adapter, { id: "c", type: "fake", enabled: true, maxParallel: 1 });
}

const agent = { id: "a", channel: "c", model: "m", effort: "medium" } as AgentDef;

function turn(over: Partial<EngineTurn> = {}): EngineTurn {
  return {
    sessionId: "s1",
    transcript: [{ role: "user", content: "go" }],
    system: "sys",
    agent,
    channel: fakeChannel([[{ kind: "text", text: "hi" }, { kind: "done" }]]),
    roleId: "lead",
    tools: new ToolRegistry([]),
    approve: async () => ({ kind: "approved" }),
    state: {},
    cwd: "/p",
    signal: new AbortController().signal,
    maxTurns: 5,
    ...over,
  };
}

const text = (s: string): ChatEvent => ({ kind: "text", text: s });
const done: ChatEvent = { kind: "done" };
const last = (evs: EngineEvent[]) => evs[evs.length - 1];
const FAKE = '[RunCommand {"command":"pnpm -r test"}]';

describe("findFakeCall", () => {
  // 1. The incident's exact shape (via KNOWN_MISNAMES — RunCommand is not a real tool).
  it("hits the incident text [RunCommand {...] with no registry names", () => {
    const hit = findFakeCall('\n\n[RunCommand {"command":"pnpm -r test"}]', []);
    expect(hit).toMatchObject({ name: "RunCommand" });
    expect(hit?.matched).toBe("RunCommand {"); // regex match starts at the name; the leading [ is excluded by design
  });

  // 2. Foreign alias.
  it("hits an alias name", () => {
    expect(findFakeCall('I will run Bash {"command":"ls"} now', ["RunTerminal"])).toMatchObject({ name: "Bash" });
  });

  // 3. Registry name with ( variant.
  it("hits a registry name with a parenthesis", () => {
    expect(findFakeCall('Call ReadFile({"path":"a"}) to check', ["ReadFile"])).toMatchObject({ name: "ReadFile" });
  });

  // 4. Long prose is never scanned.
  it("ignores content over 2000 chars", () => {
    expect(findFakeCall(`use readfile (${"x".repeat(2001)})`, ["ReadFile"])).toBeUndefined();
  });

  // 5. Mention without a bracket.
  it("ignores a bare mention with no bracket", () => {
    expect(findFakeCall("Just mention RunTerminal someday, no bracket here.", ["RunTerminal"])).toBeUndefined();
  });

  // 6. Lookbehind: the name is a prefix of a longer word.
  it("ignores a name glued to a longer word", () => {
    expect(findFakeCall('prefix RunCommandX {"a":1}', [])).toBeUndefined();
  });

  // 7. Accepted indistinguishable false positive (plan round 2): a short prose
  //     answer naming the call is matched; the re-prompt is the recovery.
  it("matches a prose sentence that names the call (accepted false positive)", () => {
    expect(findFakeCall("I will call ReadFile({path: 'x'}) next", ["ReadFile"])).toMatchObject({ name: "ReadFile" });
  });

  // 8. Gap rule: 5 spaces before the bracket is too far; 3 would match.
  it("ignores a 5-space gap before the bracket", () => {
    expect(findFakeCall("readfile     {x}", ["ReadFile"])).toBeUndefined();
    expect(findFakeCall("readfile   {x}", ["ReadFile"])).toMatchObject({ name: "ReadFile" });
  });

  // 9. Empty content.
  it("ignores empty content", () => {
    expect(findFakeCall("", ["ReadFile"])).toBeUndefined();
  });

  // 10. Escaping pin: a backslash between name and bracket is inside the gap class.
  it("matches a backslash between name and bracket", () => {
    expect(findFakeCall('ReadFile\\{"a":1}', ["ReadFile"])).toMatchObject({ name: "ReadFile" });
  });

  // Determinism: earliest position wins; the diag name field follows it.
  it("returns the earliest match when several names occur", () => {
    const hit = findFakeCall('Bash {"a":1} and later ReadFile({"b":2})', ["ReadFile"]);
    expect(hit?.name).toBe("Bash");
  });
});

describe("native-loop fake-call re-prompt", () => {
  it("I1: re-prompts once, then finishes stop on a plain answer", async () => {
    const ch = fakeChannel([
      [text(FAKE), done],
      [text("All good, tests passed."), done],
    ]);
    const t = turn({ channel: ch, maxTurns: 5 });
    const evs = await collect(nativeLoop.run(t));
    const diags = evs.filter((e) => e.kind === "diag" && e.tag === "fake_tool_call");
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ kind: "diag", detail: `RunCommand ${FAKE.length}` });
    expect(t.transcript.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(t.transcript[2]).toMatchObject({ role: "user", content: expect.stringContaining("nothing was executed") });
    expect(last(evs)).toEqual({ kind: "finished", reason: "stop" });
    expect(evs.some((e) => e.kind === "tool.request")).toBe(false);
  });

  it("I2: three fake replies end the run error without a 4th model request", async () => {
    let requests = 0;
    const ch = fakeChannel([[text(FAKE), done]], () => requests++);
    const t = turn({ channel: ch, maxTurns: 10 });
    const evs = await collect(nativeLoop.run(t));
    expect(requests).toBe(3);
    const diags = evs.filter((e) => e.kind === "diag" && e.tag === "fake_tool_call");
    expect(diags).toHaveLength(2);
    expect(t.transcript.filter((m) => m.role === "user" && m.content.includes("nothing was executed"))).toHaveLength(2);
    expect(last(evs)).toEqual({ kind: "finished", reason: "error", error: "model emitted a tool call as text 3 times; not executed" });
  });

  it("I3: an ordinary prose answer still finishes stop without a diag", async () => {
    const ch = fakeChannel([[text("The tests all pass. Nothing to do."), done]]);
    const t = turn({ channel: ch, maxTurns: 5 });
    const evs = await collect(nativeLoop.run(t));
    expect(last(evs)).toEqual({ kind: "finished", reason: "stop" });
    expect(evs.some((e) => e.kind === "diag")).toBe(false);
    expect(t.transcript.map((m) => m.role)).toEqual(["user", "assistant"]);
  });
});
