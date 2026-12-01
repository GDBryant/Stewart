import type { AgentDef, Effort } from "@stewart/config";
import { questionPrompt } from "@stewart/interaction";
import { agentContext, eligibleChain, effectiveEffort } from "@stewart/roles-skills";
import { maybeDivert } from "./divert.js";
import { heavyFirst } from "./heavyAgent.js";
import { engineFor as defaultEngineFor, type EngineTurn } from "@stewart/engines";
import { failureText, healthRepairInstruction, type Baseline, type CheckResult } from "@stewart/tasks";
import { ToolRegistry } from "@stewart/tools";
import { abortRace, AbortedRun, err, lastReply, newTaskState, type FinishReason, type TaskState } from "./turnState.js";
import { evBase, onEvent } from "./taskEvents.js";
import { handoverText } from "./handover.js";
import { cliPolicyGate, policyFailed } from "./policyGate.js";
import { screenCanonical, screenSystemText } from "./policyScreen.js";
import { verify } from "./taskVerify.js";
import type { Ctx, TaskDeps, TaskResult, TaskSpec, Verify } from "./taskTypes.js";

/** Turn budgets at or above this run until the model finishes (no cap, no budget notes). */
export const UNBOUNDED_TURNS = 1000;

/** Model-turn budget for one attempt: 1 for a repair, else spec/role budget ("unlimited" = 200). */
export function turnsFor(spec: Pick<TaskSpec, "maxTurns" | "role">, repair: boolean): number {
  if (repair) return 1;
  const budget = spec.maxTurns ?? (spec.role.turnBudget === "unlimited" ? 200 : spec.role.turnBudget);
  return budget >= UNBOUNDED_TURNS ? Number.POSITIVE_INFINITY : budget;
}

async function preparePolicy(c: Ctx, agent: AgentDef, channel: ReturnType<TaskDeps["channelFor"]>): Promise<{ system: string; error?: string }> {
  const { spec } = c;
  const events = screenCanonical(spec.transcript, channel);
  const sys = screenSystemText(await spec.system(), channel);
  events.push(...sys.events);
  for (const ev of events) await onEvent(ev, c, agent);
  await spec.onStep?.();
  return { system: sys.system, error: sys.error };
}

function failAttempt(ts: Ctx["ts"], error: string): void {
  ts.reason = "error";
  ts.error = error;
}

function turnFor(c: Ctx, agent: AgentDef, base: { channel: ReturnType<TaskDeps["channelFor"]>; system: string }, mode: { repair: boolean; effort?: Effort; maxTurns: number }): EngineTurn {
  const { spec, deps } = c;
  const { repair, effort } = mode;
  return {
    sessionId: spec.sessionId,
    transcript: spec.transcript,
    system: base.system,
    agent,
    channel: base.channel,
    roleId: spec.role.id,
    tools: repair ? new ToolRegistry([]) : spec.tools,
    hostTools: repair ? undefined : spec.hostTools,
    approve: spec.approve,
    state: spec.engineState,
    cwd: deps.paths.base,
    signal: spec.run.controller.signal,
    maxTurns: mode.maxTurns,
    window: agentContext(agent, deps.config().channels),
    ...(spec.role.think !== undefined ? { think: spec.role.think } : {}),
    effort: effort ?? effectiveEffort(spec.role, agent),
    ...(spec.beforeModelTurn ? { beforeModelTurn: (ctx?: { measured?: { tokens: number; len: number } }) => spec.beforeModelTurn!(agent, ctx) } : {}),
  };
}

async function attempt(c: Ctx, agent: AgentDef, repair = false, effort?: Effort): Promise<void> {
  const { spec, deps, ts } = c;
  const channel = deps.channelFor(agent.channel);
  const engine = (deps.engineFor ?? defaultEngineFor)(channel.cfg.type);
  spec.run.steerable = !engine.caps.ownContext;
  const maxTurns = turnsFor(spec, repair);
  ts.maxTurns = maxTurns;
  const prepared = await preparePolicy(c, agent, channel);
  if (prepared.error) return failAttempt(ts, prepared.error);
  const turn = turnFor(c, agent, { channel, system: prepared.system }, { repair, effort, maxTurns });
  const refused = await cliPolicyGate(c, channel);
  if (refused) return failAttempt(ts, refused);
  try {
    for await (const ev of engine.run(turn)) await onEvent(ev, c, agent);
  } catch (e) {
    failAttempt(ts, err(e));
  }
}

function escalate(c: Ctx, next: AgentDef, divert = false): void {
  const { spec, deps, ts } = c;
  spec.transcript.push({ role: "user", content: handoverText(c.st.prev!.id, spec.goal, ts.tried, ts.error ?? "unknown") });
  const reason = divert ? "loop_guard_divert" : ts.reason === "stop" || !ts.reason ? "check_failed" : ts.reason;
  deps.bus.emit({ kind: "run.escalated", runId: spec.runId, ...(spec.taskId ? { taskId: spec.taskId } : {}), roleId: spec.role.id, from: c.st.prev!.id, to: next.id, reason });
}

function formatRepairable(res: CheckResult): boolean {
  const failed = res.evidence.filter((e) => !e.ok);
  return failed.length > 0 && failed.every((e) => e.code === "health_invalid" && !e.detail.includes("missing file") && !e.detail.includes("scope not covered"));
}

function result(c: Ctx, baseline: Baseline, status: TaskResult["status"]): TaskResult {
  const { spec, ts } = c;
  return {
    status,
    reason: ts.reason,
    error: ts.error,
    check: c.st.last?.res,
    changed: c.st.last?.input.changed,
    baseline,
    reply: lastReply(spec.transcript),
    agentId: c.st.agent?.id,
    contract: c.st.last?.contract ?? spec.contract(),
  };
}

function canRepair(spec: TaskSpec, ts: TaskState, last: Verify | undefined): boolean {
  return !ts.repairAttempted && spec.needs?.schema === "health" && last !== undefined && formatRepairable(last.res);
}

async function repairResult(c: Ctx, baseline: Baseline): Promise<"done" | "cancelled" | false> {
  const { spec, ts } = c;
  if (ts.reason === "cancelled" || spec.run.costCapped) return "cancelled";
  if (ts.reason !== "stop") {
    if (!ts.error) ts.error = ts.reason;
    return false;
  }
  c.st.last = await verify(c, baseline);
  if (c.st.last.res.passed) return "done";
  ts.error = failureText(c.st.last.res);
  return false;
}

async function repairHealth(c: Ctx, baseline: Baseline, agent: AgentDef): Promise<"done" | "cancelled" | false> {
  const { spec, deps, ts } = c;
  if (!canRepair(spec, ts, c.st.last)) return false;
  ts.repairAttempted = true;
  deps.bus.emit({ kind: "task.repair", ...evBase(spec), reason: "health report format" });
  spec.transcript.push({ role: "user", content: healthRepairInstruction(ts.error ?? "invalid report") });
  ts.reason = "" as FinishReason;
  ts.error = undefined;
  await attempt(c, agent, true);
  return await repairResult(c, baseline);
}

/** The fallback question: a turn-limit stop offers Continue; other failures only guidance or Stop. */
function retryPrompt(c: Ctx): { question: string; options: string[] } {
  const { ts } = c;
  const agent = c.st.agent!;
  if (ts.reason === "turn_limit") {
    return { question: `Ran out of turns (${ts.maxTurns}) on ${agent.id}. Continue with a fresh budget, reply with guidance, or stop.`, options: ["Continue", "Stop"] };
  }
  return { question: `All agents for this task failed. ${ts.error ?? "failed"}\nReply with guidance to retry once more on ${agent.id}, or stop.`, options: ["Stop"] };
}

const CONTINUE_TEXT = "Continue the task from where you stopped. If you identified the change, apply it and verify it; otherwise finish the investigation first.";

async function askAndRetry(c: Ctx, baseline: Baseline): Promise<boolean> {
  const { spec, deps, ts } = c;
  const agent = c.st.agent!;
  const p = retryPrompt(c);
  const o = await deps.interaction!.ask(questionPrompt("fallback", p.question, p.options), { runId: spec.runId, roleId: spec.role.id }, spec.run.controller.signal);
  if (o.kind !== "answered" || o.value === "Stop") return false;
  spec.transcript.push({ role: "user", content: o.value === "Continue" ? CONTINUE_TEXT : o.value });
  ts.reason = "" as FinishReason;
  ts.error = undefined;
  await attempt(c, agent);
  if (ts.reason !== "stop") return true;
  c.st.last = await verify(c, baseline);
  if (!c.st.last.res.passed) {
    ts.reason = "error";
    ts.error = failureText(c.st.last.res);
  }
  return true;
}

/** One pending chain entry: the agent to attempt, the effort its attempt uses (the divert override, when it applies),
 * and whether this is the loop-guard divert (its handover is labeled `loop_guard_divert`). */
interface Pending {
  agent: AgentDef;
  effort?: Effort;
  divert?: boolean;
}

/** One chain attempt; returns a terminal TaskResult or undefined to continue the chain (with the loop-guard flag, if that tripped). */
async function tryAgent(c: Ctx, baseline: Baseline, p: Pending): Promise<{ r?: TaskResult; loop?: boolean }> {
  const { spec, ts } = c;
  if (c.st.prev) escalate(c, p.agent, p.divert);
  ts.reason = "" as FinishReason;
  ts.error = undefined;
  await attempt(c, p.agent, false, p.effort);
  c.st.agent = p.agent;
  if (ts.reason === "cancelled" || spec.run.costCapped) return { r: result(c, baseline, "cancelled") };
  if (ts.reason !== "stop") {
    if (!ts.error) ts.error = ts.reason;
    return ts.reason === "loop_guard" ? { loop: true } : {};
  }
  c.st.last = await verify(c, baseline);
  if (c.st.last.res.passed) return { r: result(c, baseline, "done") };
  ts.error = failureText(c.st.last.res);
  const repaired = await repairHealth(c, baseline, p.agent);
  if (repaired === "done" || repaired === "cancelled") return { r: result(c, baseline, repaired) };
  return {};
}

/** Try each agent in turn; a business-policy failure skips the rest of the same channel (it would block the same content).
 * On a loop-guard trip the run diverts once to the strongest reasoning-capable eligible agent (see divert.ts); the
 * diverted attempt alone uses the divert's effort override, the rest of the chain keeps its effective effort. When the
 * divert target is already in the remaining chain it is pulled to the front (tried now, once) with the override. */
async function runChain(c: Ctx, baseline: Baseline, chain: AgentDef[]): Promise<TaskResult | undefined> {
  const rest: Pending[] = chain.map((agent) => ({ agent }));
  while (rest.length) {
    const p = rest.shift()!;
    if (policyFailed(c.ts.error) && c.st.prev?.channel === p.agent.channel) continue;
    c.st.tried.add(p.agent.id);
    const { r, loop } = await tryAgent(c, baseline, p);
    c.st.prev = p.agent;
    if (r) return r;
    if (loop) divertPending(c, rest, p);
  }
  return undefined;
}

/** The loop-guard divert: pull the strongest eligible agent to the front of the pending chain (at most once per run). */
function divertPending(c: Ctx, rest: Pending[], p: Pending): void {
  const d = maybeDivert({ cfg: c.deps.config(), role: c.spec.role, current: p.agent, triedIds: [...c.st.tried], reason: c.ts.reason, run: c.spec.run });
  if (!d) return;
  const i = rest.findIndex((x) => x.agent.id === d.next.id);
  if (i >= 0) rest.splice(i, 1); // the target is already pending; try it now, once
  rest.unshift({ agent: d.next, effort: d.effort, divert: true });
}

/**
 * The one task runner: eligible chain → engine attempt → verify → escalate (handover) → optional
 * interactive retry — shared by the lead turn (taskId undefined) and delegated children.
 */
export async function runTask(spec: TaskSpec, deps: TaskDeps): Promise<TaskResult> {
  const cfg = deps.config();
  const chain = heavyFirst(spec.role, eligibleChain(spec.role, cfg.roles, cfg.agents, cfg.channels), cfg, spec.baseline !== undefined);
  const c: Ctx = { spec, deps, ts: newTaskState(), st: { last: undefined, prev: undefined, agent: undefined, tried: new Set() } };
  let baseline: Baseline;
  try {
    baseline = spec.baseline ?? (await abortRace(deps.tracker.begin(spec.taskId ? `task-${spec.taskId}` : `turn-${spec.runId}`), spec.run));
  } catch (e) {
    if (!(e instanceof AbortedRun)) throw e;
    c.ts.reason = "cancelled";
    return result(c, { id: "", kind: "unavailable", reason: "cancelled" }, "cancelled");
  }
  if (!chain.length) {
    c.ts.reason = "error";
    c.ts.error = `no qualified agent for role ${spec.role.id}: run Qualify in settings`;
    return result(c, baseline, "failed");
  }
  try {
    return (await runChain(c, baseline, chain)) ?? (await finish(c, baseline));
  } catch (e) {
    if (!(e instanceof AbortedRun)) throw e;
    c.ts.reason = "cancelled";
    return result(c, baseline, "cancelled");
  }
}

/** Interactive retry (lead only) then the terminal status. */
async function finish(c: Ctx, baseline: Baseline): Promise<TaskResult> {
  const retried = c.spec.interactive && c.st.agent ? await askAndRetry(c, baseline) : false;
  if (retried && (c.ts.reason === "cancelled" || c.spec.run.costCapped)) return result(c, baseline, "cancelled");
  if (retried && c.ts.reason === "stop" && c.st.last?.res.passed) return result(c, baseline, "done");
  return result(c, baseline, "failed");
}
