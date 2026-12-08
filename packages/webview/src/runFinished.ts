import type { RunEvent } from "@stewart/protocol";
import type { ChatItem, PlanState } from "./stateTypes.js";
import { itemRunId, lastRunIndex, splitFinal } from "./segments.js";

export function planCardItem(plan: PlanState, seq: number): ChatItem {
  return { id: `plan${seq}`, role: "system", text: "", activity: [], plan };
}

/** True when every milestone is in a terminal status. */
export function planSettled(plan: PlanState): boolean {
  return plan.milestones.length > 0 && plan.milestones.every((m) => m.status === "done" || m.status === "failed");
}

/** Apply a terminal milestone status; the plan stays active on failure or while milestones remain non-done. */
export function applyMilestone(plan: PlanState, id: string, status: "done" | "failed"): PlanState {
  const milestones = plan.milestones.map((m) => (m.id === id ? { ...m, status } : m));
  return { ...plan, milestones, active: status === "failed" ? plan.active : milestones.some((m) => m.status !== "done") };
}

/** The plan with its terminal milestones preserved and active=false (a settled card). */
export function settledPlan(plan: PlanState): PlanState {
  return { ...plan, active: false, milestones: plan.milestones.map((m) => (m.status === "running" ? { ...m, status: "failed" as const } : m)) };
}

/**
 * Merge the milestone rows of several plan cards (one plan's events can span an archived card from
 * an earlier run and the live card of the resumed run): first-seen order, last write wins per id.
 */
export function mergeMilestones(plans: PlanState[]): PlanState {
  const byId = new Map<string, PlanState["milestones"][number]>();
  let goal: string | undefined;
  for (const p of plans) {
    goal = goal ?? p.goal;
    for (const m of p.milestones) byId.set(m.id, m);
  }
  return { goal, active: false, milestones: [...byId.values()] };
}



type Finished = Extract<RunEvent, { kind: "run.finished" }>;

/** One short run-status line from run.finished's outcome. */
function outcomeText(o: { changed: string[]; verified: "command" | "files" | "none"; command?: string; tracking?: string; trackingReason?: string }): string {
  if (o.tracking === "unavailable") return `File changes not tracked${o.trackingReason ? `: ${o.trackingReason}` : ""}`;
  if (!o.changed.length) return "No files changed";
  const n = `Changed ${o.changed.length} file${o.changed.length === 1 ? "" : "s"}`;
  if (o.verified === "command") return `${n}; verified: ${o.command}`;
  if (o.verified === "files") return `${n}; required files present`;
  return `${n}, not verified`;
}

function markRunItem(items: ChatItem[], ev: Finished): ChatItem[] {
  const files = ev.outcome && ev.outcome.changed.length ? ev.outcome.changed : undefined;
  const baseline = ev.outcome?.baseline;
  const lastIdx = lastRunIndex(items, ev.runId);
  return items.map((i, idx) =>
    itemRunId(i) === ev.runId
      ? { ...i, streaming: false, ...(idx === lastIdx && files ? { filesChanged: files } : {}), ...(idx === lastIdx && baseline ? { filesBaseline: baseline } : {}) }
      : i,
  );
}

function applyFailure(items: ChatItem[], ev: Finished, nextSeq: () => number): ChatItem[] {
  const last = items[items.length - 1];
  if (ev.status !== "done" && (!last || itemRunId(last) !== ev.runId)) {
    return [...items, { id: `sys${nextSeq()}`, role: "system" as const, text: ev.error ?? ev.status, activity: [] }];
  }
  if (ev.status !== "done" && ev.error && last) {
    return items.map((i, idx) => (idx === items.length - 1 ? { ...i, streaming: false, text: i.text || ev.error! } : i));
  }
  return items;
}

function appendOutcome(items: ChatItem[], ev: Finished, nextSeq: () => number): ChatItem[] {
  if (!ev.outcome) return items;
  return [
    ...items,
    { id: `sys${nextSeq()}`, role: "system" as const, text: outcomeText(ev.outcome), activity: [], revertTurn: ev.status === "failed" || undefined },
  ];
}

export function finishedItems(items: ChatItem[], ev: Finished, nextSeq: () => number): ChatItem[] {
  return appendOutcome(applyFailure(markRunItem(splitFinal(items, ev.runId), ev), ev, nextSeq), ev, nextSeq);
}

/** Safety net for a live plan at run end (P2): when the run settled but the live plan is still active
 *  and all its milestones are terminal, return the finished card to archive — else the same items. */
export function settlePlanIfFinished(items: ChatItem[], ev: Finished, plan: PlanState | undefined, nextSeq: () => number): ChatItem[] {
  if (!plan || !plan.active || ev.status !== "done" || !planSettled(plan)) return items;
  return [...items, planCardItem({ ...settledPlan(plan), ...(plan.gen !== undefined ? { gen: plan.gen } : {}) }, nextSeq())];
}
