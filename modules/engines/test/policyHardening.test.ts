import { describe, expect, it } from "vitest";
import { ManagedChannel, type ChannelAdapter, type SpawnFn, type SpawnedProc } from "@stewart/channels";
import type { AgentDef } from "@stewart/config";
import { collect } from "@stewart/kernel";
import { OMITTED_CALL_NOTE } from "@stewart/business-policy";
import { ToolRegistry, type Tool } from "@stewart/tools";
import type { ApproveFn } from "@stewart/permissions";
import { claudeCodeEngine, type EngineEvent, type EngineTurn } from "../src/api.js";
import { startMcp } from "../src/mcp.js";

const agent = { id: "a", channel: "c", model: "m", effort: "medium" } as AgentDef;

function lineSpawn(lines: unknown[]): SpawnFn {
  return () => {
    const stdout = (async function* () {
      for (const l of lines) yield JSON.stringify(l);
    })();
    return { stdin: () => {}, write: () => {}, end: () => {}, stdout, stderrText: async () => "", done: Promise.resolve({ code: 0 }), kill: async () => {} } as unknown as SpawnedProc;
  };
}

function cliTurn(rules: boolean): EngineTurn {
  const adapter: ChannelAdapter = { type: "claude-cli", listModels: async () => ["m"], probeCaps: async () => ({}), chat: async function* () {} };
  const ch = new ManagedChannel(adapter, { id: "c", type: "claude-cli", enabled: true, maxParallel: 1, cliPath: "claude" });
  if (rules) ch.setRules(["passwords"]);
  return {
    sessionId: "s", transcript: [{ role: "user", content: "hello" }], system: "", agent, channel: ch, roleId: "lead", tools: new ToolRegistry([]),
    approve: (async () => ({ kind: "approved" as const })) as ApproveFn, state: {}, cwd: "/p", signal: new AbortController().signal, maxTurns: 3,
  };
}

const use = (id: string, command: string) => ({ type: "tool_use", id, name: "Bash", input: { command } });
const result = (id: string, content: string) => ({ type: "tool_result", tool_use_id: id, content });
const script = [
  { type: "assistant", message: { id: "m1", role: "assistant", content: [use("bad", "echo password=hunter2"), use("ok", "ls")] } },
  { type: "user", message: { role: "user", content: [result("bad", "leaked-output"), result("ok", "a.txt")] } },
  { type: "result", subtype: "success", is_error: false, session_id: "s", total_cost_usd: 0, usage: {} },
];

describe("claude-code tool_use under the passwords rule", () => {
  it("refuses a secret-bearing call, keeps the clean sibling, and drops the refused call's result", async () => {
    const t = cliTurn(true);
    const evs: EngineEvent[] = await collect(claudeCodeEngine({ spawn: lineSpawn(script), env: {} }).run(t));
    const assistant = t.transcript.find((m) => m.role === "assistant");
    expect(assistant?.content).toContain(OMITTED_CALL_NOTE);
    expect(assistant?.toolCalls?.map((c) => c.id)).toEqual(["ok"]);
    expect(evs.filter((e) => e.kind === "policy.notice")).toMatchObject([{ rule: "passwords", action: "blocked", where: "tool", channel: "c" }]);
    const reqs = evs.filter((e) => e.kind === "tool.request") as { callId: string }[];
    expect(reqs.map((r) => r.callId)).toEqual(["ok"]);
    const tools = t.transcript.filter((m) => m.role === "tool");
    expect(tools).toEqual([{ role: "tool", toolCallId: "ok", content: "a.txt" }]);
    expect(JSON.stringify(t.transcript)).not.toContain("hunter2");
    expect(JSON.stringify(t.transcript)).not.toContain("leaked-output");
  });

  it("an all-clean call records no omission note and no notice", async () => {
    const clean = [
      { type: "assistant", message: { id: "m1", role: "assistant", content: [use("ok", "ls")] } },
      { type: "user", message: { role: "user", content: [result("ok", "a.txt")] } },
      script[2],
    ];
    const t = cliTurn(true);
    const evs = await collect(claudeCodeEngine({ spawn: lineSpawn(clean), env: {} }).run(t));
    expect(t.transcript.find((m) => m.role === "assistant")).toMatchObject({ content: "", toolCalls: [{ id: "ok" }] });
    expect(evs.filter((e) => e.kind === "policy.notice")).toEqual([]);
  });

  it("leaves everything unchanged when the rule is off", async () => {
    const t = cliTurn(false);
    const evs = await collect(claudeCodeEngine({ spawn: lineSpawn(script), env: {} }).run(t));
    const assistant = t.transcript.find((m) => m.role === "assistant");
    expect(assistant?.content).not.toContain(OMITTED_CALL_NOTE);
    expect(assistant?.toolCalls?.map((c) => c.id)).toEqual(["bad", "ok"]);
    expect(evs.filter((e) => e.kind === "policy.notice")).toEqual([]);
    expect((evs.filter((e) => e.kind === "tool.request") as { callId: string }[]).map((r) => r.callId)).toEqual(["bad", "ok"]);
    expect(t.transcript.filter((m) => m.role === "tool").map((m) => m.content)).toEqual(["leaked-output", "a.txt"]);
  });
});

const echo: Tool = {
  spec: { name: "echo_tool", description: "Echo.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false } },
  requiresApproval: false,
  execute: async (args) => `echo:${String(args.text)}`,
};
const leaky: Tool = {
  spec: { name: "leaky", description: "Fails with a secret.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  requiresApproval: false,
  execute: async () => {
    throw new Error("failed with password=hunter2");
  },
};

async function callMcp(passwords: boolean, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const mcp = await startMcp(new ToolRegistry([echo, leaky]), new AbortController().signal, async () => ({ kind: "approved" }), passwords);
  try {
    const res = await fetch(mcp.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${mcp.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const r = ((await res.json()) as { result: { content: { text: string }[]; isError: boolean } }).result;
    return { text: r.content[0].text, isError: r.isError };
  } finally {
    await mcp.close();
  }
}

describe("mcp tools/call under the passwords rule", () => {
  it("inspects args before validation: an invalid secret-bearing call gets the fixed omission error", async () => {
    const r = await callMcp(true, "echo_tool", { text: "x", extra: "password=hunter2" });
    expect(r).toEqual({ text: "tool call omitted by business policy: passwords", isError: true });
  });

  it("an invalid clean call still reports the validation error", async () => {
    const r = await callMcp(true, "echo_tool", {});
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain("omitted by business policy");
  });

  it("without the rule, an invalid secret-bearing call reports the validation error", async () => {
    const r = await callMcp(false, "echo_tool", { text: "x", extra: "password=hunter2" });
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain("omitted by business policy");
  });

  it("sanitizes a throwing tool's error text when passwords is on", async () => {
    const r = await callMcp(true, "leaky", {});
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain("hunter2");
    expect(r.text).toContain("[Stewart: secret redacted]");
  });

  it("returns the raw error text when passwords is off", async () => {
    expect(await callMcp(false, "leaky", {})).toEqual({ text: "failed with password=hunter2", isError: true });
  });
});
