import type { RunEvent } from "@stewart/protocol";
import type { Inbound, SetupProbeSnapshot } from "./bridge.js";
import type { ActivityEntry, ChatItem, HandlerHost, PlanState, State, TaskRow } from "./stateTypes.js";
import { applyMilestone, finishedItems, planCardItem, settlePlanIfFinished } from "./runFinished.js";
import { appendDelta, closeSegment } from "./segments.js";
import { StoreReplies } from "./stateReplies.js";

type EventHandlers = { [K in RunEvent["kind"]]?: (ev: Extract<RunEvent, { kind: K }>) => void };

/** Inbound reply/event dispatch for Store; all state access goes through the host. */
export class StoreHandlers {
  private eventHandlers: EventHandlers = {
    "run.started": (ev) => {
      this.patch({ busyRunId: ev.runId, lastRunId: ev.runId, tasks: [], cost: undefined });
      // Open the assistant turn immediately so steps and the files-changed footer have a home
      // even when the run produces no text deltas.
      this.host.mutateAssistant(ev.runId, (it) => {
        it.streaming = true;
      });
    },
    "task.created": (ev) => this.onTaskEvent(ev),
    "task.started": (ev) => this.onTaskEvent(ev),
    "task.done": (ev) => this.onTaskEvent(ev),
    "task.failed": (ev) => this.onTaskEvent(ev),
    "task.repair": (ev) => this.addActivity(ev.runId, "repair", `format repair: ${ev.reason}`),
    "cost.limit_reached": (ev) => this.onCostEvent(ev),
    "cost.limit_raised": (ev) => this.onCostEvent(ev),
    "cost.summary": (ev) => this.onCostEvent(ev),
    "text_delta": (ev) =>
      this.mutateAssistant(ev.runId, (it) => appendDelta(it, ev.text)),
    "reasoning_delta": (ev) =>
      this.mutateAssistant(ev.runId, (it) => {
        it.reasoning = (it.reasoning ?? "") + ev.text;
      }),
    "tool.request": (ev) => {
      const { itemId, index } = this.host.addActivity(ev.runId, "tool", { tool: ev.tool, category: ev.category, text: ev.tool });
      this.pendingTools.set(ev.callId, { tool: ev.tool, category: ev.category, itemId, index });
    },
    "tool.outcome": (ev) => {
      const p = this.pendingTools.get(ev.callId);
      this.pendingTools.delete(ev.callId);
      this.host.updateActivityAt(p?.itemId ?? ev.runId, p?.index, {
        kind: ev.ok ? "tool-ok" : "tool-fail",
        text: ev.summary || p?.tool || "",
        ...(p?.tool !== undefined ? { tool: p.tool } : {}),
        ...(p?.category !== undefined ? { category: p.category } : {}),
      });
    },
    "check.result": (ev) => this.onCheckResult(ev),
    "policy.notice": (ev) => this.addActivity(ev.runId, "policy", policyText(ev)),
    "run.escalated": (ev) => this.addActivity(ev.runId, "escalated", `${ev.from} → ${ev.to}: ${ev.reason}`),
    ask_user: (ev) =>
      this.patch({
        items: closeSegment(this.state.items, ev.runId),
        questions: [...this.state.questions, { questionId: ev.questionId, runId: ev.runId, question: ev.question, options: ev.options }],
      }),
    "question.withdrawn": (ev) => this.patch({ questions: this.state.questions.filter((q) => q.questionId !== ev.questionId) }),
    "approval.request": (ev) => this.patch({ approvals: [...this.state.approvals, { approvalId: ev.approvalId, runId: ev.runId, tool: ev.tool, args: ev.args, category: ev.category }] }),
    "plan.approved": () => this.patch({ plan: { active: true, milestones: [] } }),
    "milestone.started": (ev) => this.onMilestoneStarted(ev),
    "milestone.done": (ev) => this.onMilestoneSet(ev.milestoneId, "done"),
    "milestone.failed": (ev) => this.onMilestoneSet(ev.milestoneId, "failed"),
    "run.reverted": (ev) =>
      this.patch({
        items: [
          ...this.state.items,
          { id: `sys${this.host.nextItemSeq()}`, role: "system" as const, text: `Reverted: ${ev.filesRestored.join(", ")}`, activity: [] },
        ],
      }),
    "setup.event": (ev) => this.onSetupEvent(ev),
    "chat.local": (ev) =>
      this.patch({
        items: [...this.state.items, { id: `loc${this.host.nextItemSeq()}`, role: "assistant" as const, text: ev.text, activity: [] }],
      }),
    "chat.cleared": (ev) => {
      if (ev.sessionId !== undefined && this.state.sessionId !== undefined && ev.sessionId !== this.state.sessionId) return;
      this.pendingTools.clear();
      this.patch({ items: [], tasks: [], cost: undefined, plan: undefined, busyRunId: undefined, sessionId: undefined, questions: [], approvals: [] });
    },
    "run.finished": (ev) => this.onRunFinished(ev),
  };

  private readonly replies: StoreReplies;
  constructor(private readonly host: HandlerHost) {
    this.replies = new StoreReplies(host);
  }
  private pendingTools = new Map<string, { tool: string; category: string; itemId: string; index: number }>();

  private get state(): State {
    return this.host.getState();
  }
  private patch(p: Partial<State>): void {
    this.host.patch(p);
  }
  private mutateAssistant(runId: string, fn: (it: ChatItem) => void): void {
    this.host.mutateAssistant(runId, fn);
  }
  private addActivity(runId: string, kind: string, text?: string | (Pick<ActivityEntry, "tool" | "category"> & { text?: string })): { itemId: string; index: number } {
    return this.host.addActivity(runId, kind, text);
  }
  private patchTask(taskId: string | undefined, update: (t: TaskRow) => Partial<TaskRow>): void {
    this.host.patchTask(taskId, update);
  }

  onInbound(m: Inbound): void {
    if (m.type === "event") return this.onEvent(m.ev);
    this.replies.onReply(m);
  }

  private dispatch<M extends string>(handlers: Partial<Record<M, (m: never) => void>>, type: M, msg: unknown): void {
    if (!Object.hasOwn(handlers, type)) return;
    (handlers[type] as ((m: unknown) => void) | undefined)?.(msg);
  }

  private onEvent(ev: RunEvent): void {
    this.dispatch(this.eventHandlers, ev.kind, ev);
  }

  private onCheckResult(ev: Extract<RunEvent, { kind: "check.result" }>): void {
    if (ev.passed) {
      this.addActivity(ev.runId, "tool-ok", "check passed");
      return;
    }
    this.patch({
      items: [...this.state.items, { id: `sys${this.host.nextItemSeq()}`, role: "system" as const, text: `Check failed: ${ev.evidence.join("; ")}`, activity: [] }],
    });
  }

  private onSetupEvent(ev: Extract<RunEvent, { kind: "setup.event" }>): void {
    const e = (ev as { event?: { kind?: string; snapshot?: SetupProbeSnapshot } }).event;
    if (e?.kind === "probe.state" && e.snapshot) this.patch({ smoke: e.snapshot });
  }

  private onMilestoneStarted(ev: Extract<RunEvent, { kind: "milestone.started" }>): void {
    const ms = this.state.plan?.milestones ?? [];
    const next = ms.some((m) => m.id === ev.milestoneId)
      ? ms.map((m) => (m.id === ev.milestoneId ? { ...m, status: "running" as const } : m))
      : [...ms, { id: ev.milestoneId, title: ev.title, status: "running" as const }];
    this.patch({ plan: { active: true, milestones: next } });
  }

  private onMilestoneSet(id: string, status: "done" | "failed"): void {
    const plan = this.state.plan;
    if (!plan) {
      // A terminal milestone event after the live card was already archived (or a second run's card
      // was discarded) must not be dropped (P2): update the most recent plan card in the transcript.
      const items = this.state.items;
      const at = [...items].reverse().findIndex((i) => i.plan !== undefined);
      if (at === -1) return;
      const idx = items.length - 1 - at;
      const card = items[idx]!;
      const next = applyMilestone(card.plan!, id, status);
      this.patch({ items: items.map((i, n) => (n === idx ? { ...i, plan: next } : i)) });
      return;
    }
    const next = applyMilestone(plan, id, status);
    if (next.active) return this.patch({ plan: next });
    this.patch({ plan: undefined, items: [...this.state.items, planCardItem(next, this.host.nextItemSeq())] });
  }

  private onTaskEvent(ev: Extract<RunEvent, { kind: `task.${string}` }>): void {
    switch (ev.kind) {
      case "task.created":
        return this.patch({
          tasks: [...this.state.tasks, { taskId: ev.taskId ?? "", roleId: ev.roleId ?? "", title: ev.title, status: "pending" }],
        });
      case "task.started":
        return this.patchTask(ev.taskId, (t) => ({ status: "running", agentId: ev.agentId ?? t.agentId, startedAt: Date.now() }));
      case "task.done":
        return this.patchTask(ev.taskId, () => ({ status: "done", summary: ev.summary }));
      case "task.failed":
        return this.patchTask(ev.taskId, () => ({ status: "failed", summary: ev.error }));
    }
  }

  private onCostEvent(ev: Extract<RunEvent, { kind: "cost.limit_reached" | "cost.limit_raised" | "cost.summary" }>): void {
    switch (ev.kind) {
      case "cost.limit_reached":
        return this.patch({
          cost: {
            ...(this.state.cost ?? {
              overshootUsd: 0,
              byRole: {},
              byAgent: {},
            }),
            capUsd: ev.capUsd,
            accruedUsd: ev.accruedUsd,
          },
        });
      case "cost.limit_raised":
        return this.patch({ cost: this.state.cost ? { ...this.state.cost, capUsd: ev.capUsd } : this.state.cost });
      case "cost.summary":
        return this.patch({
          cost: {
            capUsd: ev.capUsd,
            accruedUsd: ev.accruedUsd,
            overshootUsd: ev.overshootUsd,
            byRole: ev.byRole,
            byAgent: ev.byAgent,
          },
        });
    }
  }

  private onRunFinished(ev: Extract<RunEvent, { kind: "run.finished" }>): void {
    const items = finishedItems(this.state.items, ev, () => this.host.nextItemSeq());
    // Safety net (P2): a live plan whose milestones all settled (done/failed) before this run ended
    // is archived into the transcript instead of staying pinned (covers cores that predate the
    // plan.completed / plan.failed events). A plan with pending milestones (resumable) is untouched.
    const settled = settlePlanIfFinished(items, ev, this.state.plan, () => this.host.nextItemSeq());
    const plan = settled !== items ? undefined : this.state.plan;
    this.pendingTools.clear();
    // A green run supersedes earlier per-task failures: drop the stale "failed" rows (a retry that
    // passed leaves no task event to supersede the old row). A failed/cancelled run keeps settling
    // pending/running rows to failed, as before.
    const tasks = ev.status === "done"
      ? this.state.tasks.filter((t) => t.status !== "failed")
      : this.state.tasks.map((t) =>
        t.status === "pending" || t.status === "running"
          ? { ...t, status: "failed" as const, summary: t.summary ?? (ev.status === "cancelled" ? "cancelled" : "run ended") }
          : t,
      );
    this.patch({ items: settled, plan, tasks, busyRunId: undefined, lastRunId: ev.runId });
  }
}

const POLICY_VERB = { blocked: "blocked outgoing content", withheld: "withheld a tool result", redacted: "redacted secret lines", refused: "refused to start" } as const;

/** One line for a business-policy notice: rule, channel and position, never message text. */
function policyText(ev: Extract<RunEvent, { kind: "policy.notice" }>): string {
  const at = ev.action === "refused" ? "" : ` (${ev.where} #${ev.msgIndex})`;
  return `business policy ${POLICY_VERB[ev.action]} on ${ev.channel}: ${ev.rule}${at}`;
}
