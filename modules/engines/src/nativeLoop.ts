import type { ToolCall } from "@stewart/kernel";
import { parseToolCalls } from "@stewart/toolcall-format";
import { ToolRegistry } from "@stewart/tools";
import type { Engine, EngineEvent, EngineTurn } from "./types.js";
import { ReadGuard } from "./readGuard.js";
import { ExploreGuard } from "./exploreGuard.js";
import { LoopGuard } from "./loopGuard.js";
import { runFunction } from "./functionRun.js";
import { ReasoningPolicy } from "./reasoningPolicy.js";
import { findFakeCall } from "./fakeCall.js";
import { modelTurn, type ModelOut } from "./nativeModel.js";
import { executeBatch, isParallel, type Seen } from "./nativeToolExec.js";
import { budgetTurn, dropCalls } from "./nativeBudget.js";

/** The provider's prompt-token count for a request that sent `len` transcript messages, when it reported one. */
function measuredOf(out: ModelOut, len: number): { tokens: number; len: number } | undefined {
  return out.inTokens > 0 ? { tokens: out.inTokens, len } : undefined;
}

function mergeHostTools(raw: EngineTurn): EngineTurn {
  return raw.hostTools ? { ...raw, tools: new ToolRegistry([...raw.tools.tools, ...raw.hostTools.tools]) } : raw;
}

function schemaOf(turn: EngineTurn): Record<string, Record<string, unknown>> {
  return Object.fromEntries(turn.tools.specs.map((s) => [s.name, s.parameters]));
}

/** A no-calls reply that parses to executable calls is patched onto the assistant transcript and executed. */
function tryTextCalls(turn: EngineTurn, content: string): ToolCall[] | undefined {
  if (!content.trim()) return undefined;
  const res = parseToolCalls(content, schemaOf(turn));
  if (!res.calls.length) return undefined;
  const msg = turn.transcript[turn.transcript.length - 1];
  if (msg?.role === "assistant") {
    msg.content = res.clean || content;
    msg.toolCalls = res.calls;
  }
  return res.calls;
}

interface NoCalls {
  event: EngineEvent;
  retry: boolean;
  /** Translated text calls to execute this turn (when the reply was a well-formed call written as text). */
  calls?: ToolCall[];
}

function noCallsOutcome(turn: EngineTurn, content: string, fakeRetries: number): NoCalls {
  const res = tryTextCalls(turn, content);
  if (res) return { retry: false, calls: res, event: { kind: "diag", tag: "text_tool_call", detail: res.map((c) => c.name).join(", ") } };
  const hit = findFakeCall(content, turn.tools.specs.map((s) => s.name));
  if (!hit) return { retry: false, event: { kind: "finished", reason: "stop" } };
  const errors = tryTextCallsErrors(turn, content);
  const tc = errors.map((e) => e.code).join(",");
  if (fakeRetries < MAX_FAKE_RETRIES) {
    turn.transcript.push({ role: "user", content: FAKE_CALL_NUDGE });
    return { retry: true, event: { kind: "diag", tag: "fake_tool_call", detail: `${hit.name} ${content.length}${tc ? `; ${tc}` : ""}` } };
  }
  return { retry: false, event: { kind: "finished", reason: "error", error: `model emitted a tool call as text ${MAX_FAKE_RETRIES + 1} times; not executed` } };
}

function tryTextCallsErrors(turn: EngineTurn, content: string): { code: string }[] {
  if (!content.trim()) return [];
  try {
    return parseToolCalls(content, schemaOf(turn)).errors;
  } catch {
    return [];
  }
}

function postBatchStop(turn: EngineTurn, g: Guards): EngineEvent | undefined {
  if (g.loop.trip) return { kind: "finished", reason: "loop_guard", error: g.loop.trip };
  if (turn.signal.aborted) return { kind: "finished", reason: "cancelled" };
  return undefined;
}

async function* run(raw: EngineTurn): AsyncGenerator<EngineEvent, void> {
  const turn = mergeHostTools(raw);
  const g = newGuards(turn);
  const policy = g.policy;
  const reads = g.reads;
  let measured: { tokens: number; len: number } | undefined;
  let fakeRetries = 0;
  for (let n = 0; n < turn.maxTurns; n++) {
    if (turn.signal.aborted) {
      yield { kind: "finished", reason: "cancelled" };
      return;
    }
    reads.turn = n;
    const next = yield* modelStep({ turn, g, measured, fakeRetries, n }, policy);
    if (next === "salvage") break;
    if (next === "stop") return; // the model turn ended the run silently (no output, no retryable call)
    if (next === "retry") {
      fakeRetries++;
      continue;
    }
    measured = next.measured;
    const stop = postBatchStop(turn, g);
    if (stop) {
      yield stop;
      return;
    }
  }
  yield { kind: "finished", reason: "turn_limit" };
}

/** Per-iteration state `run` threads through `modelStep` (measured is updated in place). */
interface StepCtx {
  turn: EngineTurn;
  g: Guards;
  measured: { tokens: number; len: number } | undefined;
  fakeRetries: number;
  n: number;
}

/** One loop iteration: the model turn, the no-calls salvage/retry outcome, and one batch of tool calls. */
async function* modelStep(
  ctx: StepCtx,
  policy: ReasoningPolicy,
): AsyncGenerator<EngineEvent, "retry" | "salvage" | "stop" | { measured: { tokens: number; len: number } | undefined }> {
  const { turn, g, n } = ctx;
  if (await turn.beforeModelTurn?.({ measured: ctx.measured })) ctx.measured = undefined;
  const salvage = budgetTurn(turn, n);
  const sentLen = turn.transcript.length;
  const out = yield* modelTurn(turn, policy, salvage);
  if (!out) return "stop";
  ctx.measured = measuredOf(out, sentLen);
  if (salvage) {
    dropCalls(turn);
    return "salvage";
  }
  let calls: ToolCall[] = out.calls;
  if (!calls.length) {
    const outcome = noCallsOutcome(turn, out.content, ctx.fakeRetries);
    yield outcome.event;
    if (outcome.retry) return "retry";
    if (!outcome.calls) return "stop";
    calls = outcome.calls;
  }
  yield* runBatches(turn, calls, g);
  return { measured: ctx.measured };
}

/** Re-prompts allowed when the model emits a tool call as plain text; the next one ends the run `error`. */
const MAX_FAKE_RETRIES = 2;
const FAKE_CALL_NUDGE = "[Stewart] Your last reply contained a tool call written as plain text — nothing was executed. Either emit a proper tool call, or give your final answer directly.";

/** Per-run guards the loop consults after each batch of tool calls. */
interface Guards {
  loop: LoopGuard;
  policy: ReasoningPolicy;
  explore: ExploreGuard;
  reads: ReadGuard;
}

function newGuards(turn: EngineTurn): Guards {
  const canWrite = ["WriteFile", "EditFile", "ApplyPatch"].some((t) => turn.tools.find(t));
  return { loop: new LoopGuard(), policy: new ReasoningPolicy(), explore: new ExploreGuard({ root: turn.cwd, canWrite }), reads: new ReadGuard() };
}

async function* runBatches(turn: EngineTurn, calls: ToolCall[], g: Guards): AsyncGenerator<EngineEvent, void> {
  const seen = new Map<string, Seen>();
  for (let i = 0; i < calls.length; ) {
    let j = i;
    while (j < calls.length && isParallel(turn, calls[j]) === isParallel(turn, calls[i])) j++;
    const batch = calls.slice(i, j);
    i = j;
    if (turn.signal.aborted) {
      for (const call of batch) turn.transcript.push({ role: "tool", toolCallId: call.id, content: "Not executed: cancelled" });
    } else {
      yield* executeBatch(turn, batch, { seen, reads: g.reads });
    }
  }
  const { warnings, nudges } = collectWarnings(seen, g);
  for (const w of nudges) yield { kind: "diag", tag: "exploration_nudge", detail: w.slice(0, 160) };
  g.policy.observe([...seen.values()], warnings.length > 0);
  if (warnings.length && !g.loop.trip) turn.transcript.push({ role: "user", content: warnings.join("\n") });
}

/** Loop-guard warnings and exploration nudges for one finished batch; `nudges` are the exploration ones (also logged). */
function collectWarnings(seen: Map<string, Seen>, g: Guards): { warnings: string[]; nudges: string[] } {
  const warnings: string[] = [];
  const nudges: string[] = [];
  for (const { call, ok, result } of seen.values()) {
    const w = g.loop.record({ name: call.name, args: call.arguments, ok, result });
    if (w) warnings.push(w);
    const nudge = g.explore.record(call, ok);
    if (nudge) nudges.push(nudge);
  }
  g.loop.endTurn();
  const stall = g.explore.endTurn();
  if (stall) nudges.push(stall);
  return { warnings: [...warnings, ...nudges], nudges };
}

/** Stewart's own tool loop over a channel's native tool calling. */
export const nativeLoop: Engine = { id: "native-loop", caps: { ownTools: false, ownContext: false }, run, complete: runFunction };
