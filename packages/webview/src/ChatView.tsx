import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { State, Store } from "./state.js";
import { Composer } from "./Composer.js";
import { activeLeadId } from "./rolesSection.js";
import { MessageItem, ApprovalCard, QuestionCard } from "./MessageItem.js";

export function ChatView({ store }: { store: Store }) {
  const s = store.state;
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => endRef.current?.scrollIntoView?.({ block: "end" }), [s.items.length, s.items.at(-1)?.text, s.items.at(-1)?.activity.length]);
  const approve: Store["approve"] = (approvalId, grant) => store.approve(approvalId, grant);
  const anchored = s.tasksAnchor !== undefined && s.items.some((i) => i.id === s.tasksAnchor);
  return (
    <div class="chat">
      <ChatBar store={store} />
      {s.historyOpen ? <HistoryPanel store={store} /> : null}
      <div class="items">
        {s.items.map((it) => (
          <Fragment key={it.id}>
            {it.plan ? (
              <PlanCard plan={it.plan} store={store} />
            ) : (
              <MessageItem item={it} onRevertTurn={() => store.revert("turn")} onOpenFile={(p) => store.openFileDiff(p, it.filesBaseline)} />
            )}
            {it.id === s.tasksAnchor ? <TaskBlocks tasks={s.tasks} /> : null}
          </Fragment>
        ))}
        {s.plan ? <PlanCard plan={s.plan} store={store} /> : null}
        {!anchored ? <TaskBlocks tasks={s.tasks} /> : null}
        {s.cost ? <CostCard cost={s.cost} /> : null}
        {s.approvals.map((a) => (
          <ApprovalCard key={a.approvalId} approval={a} onApprove={approve} />
        ))}
        {s.questions.map((q) => (
          <QuestionCard key={q.questionId} q={q} onAnswer={(a) => store.answer(q.questionId, a)} />
        ))}
        <NoLeadEmptyState store={store} />
        <div ref={endRef} />
      </div>
      <Composer store={store} />
    </div>
  );
}

export function ChatBar({ store }: { store: Store }) {
  const s = store.state;
  const locked = store.sessionLocked();
  return (
    <div class="chat-bar">
      <button class="small" disabled={locked} title={locked ? "available when the current run finishes" : undefined} onClick={() => store.newSession()}>New chat</button>
      <button class="small" onClick={() => store.toggleHistory()}>History</button>
      <button
        class={s.bypass ? "small deny" : "small"}
        aria-pressed={s.bypass}
        title="Auto-approve all tool calls"
        onClick={() => store.toggleBypass()}
      >
        {s.bypass ? "Bypass is ON" : "Bypass is OFF"}
      </button>
      {s.sessionId ? <span class="badge">{s.sessionId}</span> : null}
    </div>
  );
}

function HistoryPanel({ store }: { store: Store }) {
  const s = store.state;
  const locked = store.sessionLocked();
  return (
    <div class="card history">
      <div class="card-title">Sessions</div>
      {s.sessions.length ? (
        s.sessions.map((sess) => {
          const active = sess.sessionId === s.sessionId;
          return (
            <div key={sess.sessionId} class={`session-row ${active ? "active" : ""}`}>
              <button class="session-open" disabled={locked} title={locked ? "available when the current run finishes" : sess.sessionId} onClick={() => store.openSession(sess.sessionId)}>
                {sess.title || sess.sessionId}
              </button>
              <span class="session-meta">
                {new Date(sess.savedAt).toLocaleString()} · {sess.messageCount} msg
              </span>
              <button class="small deny" disabled={active && locked} title={active && locked ? "available when the current run finishes" : undefined} onClick={() => store.deleteSession(sess.sessionId)}>Delete</button>
            </div>
          );
        })
      ) : (
        <p class="hint">No saved sessions.</p>
      )}
    </div>
  );
}

function PlanCard({ plan, store }: { plan: NonNullable<import("./stateTypes.js").State["plan"]>; store: Store }) {
  return (
    <div class="card plan">
      <div class="card-title">Plan{plan.goal ? `: ${plan.goal}` : ""}</div>
      {plan.milestones.map((m) => (
        <div key={m.id} class="task-row">
          <span class="task-role">{m.id}</span>
          <span class="task-title">{m.title}</span>
          <span class={`task-status ${m.status}`}>{m.status}</span>
          {m.status === "done" && m.checkpoint ? (
            <button class="small" onClick={() => store.revert(m.checkpoint)}>Revert</button>
          ) : null}
        </div>
      ))}
      {plan.active ? (
        <button class="small" onClick={() => store.resumePlan()}>Resume plan</button>
      ) : null}
    </div>
  );
}

export function fmtElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const h = Math.floor(m / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m % 60)}:${pad(sec % 60)}` : `${m}:${pad(sec % 60)}`;
}

function TaskBlocks({ tasks }: { tasks: State["tasks"] }) {
  return (
    <Fragment>
      {tasks.some((t) => t.status === "running") ? <ActiveTasks tasks={tasks} /> : null}
      {tasks.length ? <TaskCard tasks={tasks} /> : null}
    </Fragment>
  );
}

function ActiveTasks({ tasks }: { tasks: { taskId: string; roleId: string; agentId?: string; title: string; status: string; startedAt?: number }[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div class="card active-tasks">
      <div class="card-title">
        Active
      </div>
      {tasks
        .filter((t) => t.status === "running")
        .map((t) => (
          <div key={t.taskId} class="active-task">
            <span class="task-role">{t.roleId}</span>
            <span class="task-agent">{t.agentId ?? ""}</span>
            <span class="task-title">{t.title}</span>
            <span class="task-timer">{fmtElapsed(now - (t.startedAt ?? now))}</span>
          </div>
        ))}
    </div>
  );
}

function TaskCard({ tasks }: { tasks: { taskId: string; roleId: string; title: string; status: string; summary?: string; waitingOn?: string }[] }) {
  return (
    <div class="card tasks">
      <div class="card-title">Tasks</div>
      {tasks.map((t) => (
        <div key={t.taskId} class={`task ${t.status}`}>
          <span class="task-role">{t.roleId}</span>
          <span class="task-title">{t.title}</span>
          <span class="task-status">{t.status === "waiting" && t.waitingOn ? `waiting for ${t.waitingOn}` : t.status}</span>
          {t.summary && t.status !== "done" ? <div class="task-summary">{t.summary}</div> : null}
        </div>
      ))}
    </div>
  );
}

function CostCard({ cost }: { cost: { capUsd: number; accruedUsd: number; overshootUsd: number; byRole: Record<string, number> } }) {
  return (
    <div class="card cost">
      <div class="card-title">
        Cost <span class="badge">${cost.accruedUsd.toFixed(2)} of ${cost.capUsd.toFixed(2)}</span>
        {cost.overshootUsd > 0 ? <span class="badge warn">overshoot ${cost.overshootUsd.toFixed(2)}</span> : null}
      </div>
      {Object.entries(cost.byRole).map(([role, usd]) => (
        <div key={role} class="cost-row">
          <span class="cost-role">{role}</span>
          <span class="cost-usd">${usd.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}
/** Actionable empty state: no enabled agent-kind role means chat cannot run — offer the two population paths. */
function NoLeadEmptyState({ store }: { store: Store }) {
  const roles = store.state.config?.summary.roles;
  if (!roles || activeLeadId(roles)) return null;
  return (
    <div class="card empty-lead">
      <p><b>Chat is unavailable:</b> no enabled agent-kind role. Enable one and bind an agent to it.</p>
      <div class="row">
        <button class="send" onClick={() => { store.setWizardOpen(true); store.setView("settings"); }}>Run setup</button>
        <button class="small" onClick={() => store.addDefaultRoles()}>Add defaults</button>
        <button class="small" onClick={() => store.setView("settings")}>Open roles</button>
      </div>
    </div>
  );
}
