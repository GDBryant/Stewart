import type { ChatMessage, ToolCall } from "@stewart/kernel";
import { errorMessage } from "@stewart/kernel";
import { categoryOf, type ToolPreview } from "@stewart/permissions";
import { outcomeMessage, type Tool, type ToolExecCtx, type ToolOutcome } from "@stewart/tools";
import { sanitizeText } from "@stewart/business-policy";
import type { EngineEvent, EngineTurn } from "./types.js";
import { capOutput, outputCap } from "./outputCap.js";
import type { ReadGuard } from "./readGuard.js";

export interface Seen {
  call: ToolCall;
  ok: boolean;
  result: string;
}

export interface BatchCtx {
  seen?: Map<string, Seen>;
  reads?: ReadGuard;
}

const TOOL_TIMEOUT_MS = 120_000;
const SUMMARY_CAP = 200;
const WRITE_TOOLS = new Set(["WriteFile", "EditFile", "ApplyPatch"]);

function summaryOf(outcome: ToolOutcome): string {
  const first = outcomeMessage(outcome).split("\n")[0];
  return first.length > SUMMARY_CAP ? `${first.slice(0, SUMMARY_CAP)}…` : first;
}

async function previewOf(tool: Tool, call: ToolCall): Promise<{ preview: ToolPreview | null; error?: string }> {
  if (!tool.preview) return { preview: null };
  try {
    return { preview: (await tool.preview(call.arguments)) ?? null };
  } catch (e) {
    return { preview: null, error: errorMessage(e) };
  }
}

interface ExecReq { tool: Tool; call: ToolCall; preview: ToolPreview | null; signal: AbortSignal; ctx: ToolExecCtx }

async function execWithTimeout(turn: EngineTurn, req: ExecReq) {
  const { tool, call, preview, signal, ctx } = req;
  const exec = tool.execute(call.arguments, preview, signal, ctx);
  if (tool.awaitsUser || tool.noTimeout) return exec;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      exec,
      new Promise<never>((_r, rej) => {
        timer = setTimeout(() => rej(new Error(`tool timed out after ${TOOL_TIMEOUT_MS / 1000}s`)), TOOL_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function projector(turn: EngineTurn) {
  return turn.channel.policyRules.includes("passwords") ? sanitizeText : undefined;
}

function projected(turn: EngineTurn, text: string): { text?: string; failure?: string } {
  if (!turn.channel.policyRules.includes("passwords")) return { text };
  const out = sanitizeText(text);
  return out.status === "uninspectable" ? { failure: "tool output could not be inspected safely" } : { text: out.text };
}

function outcomeSuccess(turn: EngineTurn, call: ToolCall, out: string | { text: string; images?: string[] }, c: { ctx: ToolExecCtx; reads?: ReadGuard }): ToolOutcome {
  const raw = typeof out === "string" ? out : out.text;
  const safe = c.ctx.projected ? { text: raw } : projected(turn, raw);
  if (safe.failure) return { kind: "failure", message: safe.failure };
  const text = safe.text ?? "";
  const dup = c.reads?.check(call, text, turn.transcript);
  return { kind: "success", content: dup ?? capOutput(text, outputCap(turn.window), call.name), images: typeof out === "string" ? undefined : out.images };
}

function outcomeFailure(turn: EngineTurn, e: unknown): ToolOutcome {
  if (turn.signal.aborted) return { kind: "failure", message: "cancelled" };
  const safe = projected(turn, errorMessage(e));
  return { kind: "failure", message: safe.text ?? "tool error could not be inspected safely" };
}

async function invoke(turn: EngineTurn, call: ToolCall, x: BatchCtx, p: { tool: Tool; preview: ToolPreview | null }): Promise<ToolOutcome> {
  if (p.tool.requiresApproval) {
    const d = turn.signal.aborted ? { kind: "rejected" as const, reason: "cancelled" } : await turn.approve(call, p.preview, { roleId: turn.roleId });
    if (d.kind === "rejected") return { kind: "rejected", reason: d.reason };
  }
  try {
    const ctx: ToolExecCtx = { projectText: projector(turn) };
    const out = await execWithTimeout(turn, { tool: p.tool, call, preview: p.preview, signal: turn.signal, ctx });
    return outcomeSuccess(turn, call, out, { ctx, reads: x.reads });
  } catch (e) {
    return outcomeFailure(turn, e);
  }
}

function writeRecord(call: ToolCall, outcome: ToolOutcome): { path: string; ok: boolean; message?: string } | null {
  if (!WRITE_TOOLS.has(call.name) || typeof call.arguments.path !== "string") return null;
  const ok = outcome.kind === "success";
  return { path: call.arguments.path, ok, message: ok ? undefined : outcomeMessage(outcome) };
}

interface Prepared {
  rc: ToolCall;
  tool?: Tool;
  preview: ToolPreview | null;
  early?: ToolOutcome;
  note?: string;
}

async function prepare(turn: EngineTurn, call: ToolCall): Promise<Prepared> {
  const resolved = turn.tools.resolve(call);
  if ("error" in resolved) return { rc: call, preview: null, early: { kind: "invalid", reason: resolved.error } };
  const rc = resolved.call;
  const tool = turn.tools.find(rc.name);
  const { preview, error } = tool ? await previewOf(tool, rc) : { preview: null };
  return { rc, tool, preview, early: error ? { kind: "failure", message: error } : undefined, note: resolved.note };
}

async function* executeCall(
  turn: EngineTurn,
  call: ToolCall,
  x: BatchCtx,
  transcript: ChatMessage[] = turn.transcript,
): AsyncGenerator<EngineEvent, void> {
  const p = await prepare(turn, call);
  yield { kind: "tool.request", callId: call.id, tool: p.rc.name, args: p.rc.arguments, category: categoryOf(p.preview) ?? "OTHER" };
  const outcome = p.early ?? (await invoke(turn, p.rc, x, { tool: p.tool as Tool, preview: p.preview }));
  const result = outcomeMessage(outcome) + (p.note ? `\n[${p.note}]` : "");
  transcript.push({ role: "tool", toolCallId: call.id, content: result });
  if (outcome.kind === "success" && outcome.images?.length) {
    transcript.push({ role: "user", content: `[image from ${p.rc.name}]`, images: outcome.images });
  }
  x.seen?.set(call.id, { call: p.rc, ok: outcome.kind === "success", result });
  yield { kind: "tool.outcome", callId: call.id, ok: outcome.kind === "success", summary: summaryOf(outcome) };
  const rec = writeRecord(p.rc, outcome);
  if (rec) yield { kind: "write", record: rec };
}

export function isParallel(turn: EngineTurn, call: ToolCall): boolean {
  return turn.tools.find(call.name)?.parallel === true;
}

/** Consecutive calls flagged `parallel` run concurrently; tool messages join the transcript in call order. */
export async function* executeBatch(turn: EngineTurn, calls: ToolCall[], x: BatchCtx = {}): AsyncGenerator<EngineEvent, void> {
  if (calls.length === 1 || !calls.every((c) => isParallel(turn, c))) {
    for (const call of calls) {
      if (turn.signal.aborted) turn.transcript.push({ role: "tool", toolCallId: call.id, content: "Not executed: cancelled" });
      else yield* executeCall(turn, call, x, turn.transcript);
    }
    return;
  }
  const queue: EngineEvent[] = [];
  const buffers = calls.map(() => [] as ChatMessage[]);
  let wake: (() => void) | undefined;
  let pending = calls.length;
  const c: PumpCtx = { queue, done: () => pending--, wake: () => wake?.(), x };
  calls.forEach((call, i) => {
    void pump(turn, call, buffers[i], c);
  });
  while (pending > 0 || queue.length) {
    while (queue.length) yield queue.shift()!;
    if (pending > 0) await new Promise<void>((r) => (wake = r));
  }
  for (const buf of buffers) turn.transcript.push(...buf);
}

interface PumpCtx {
  queue: EngineEvent[];
  done: () => void;
  wake: () => void;
  x: BatchCtx;
}

async function pump(turn: EngineTurn, call: ToolCall, buf: ChatMessage[], c: PumpCtx): Promise<void> {
  try {
    for await (const ev of executeCall(turn, call, c.x, buf)) {
      c.queue.push(ev);
      c.wake();
    }
  } finally {
    c.done();
    c.wake();
  }
}
