import { STEWART_GUIDANCE_MARKER } from "@stewart/protocol";
import type { AtlassianSiteStatus, Inbound, StoredMessage } from "./bridge.js";
import type { ChatItem, HandlerHost, PlanState, State } from "./stateTypes.js";
import { planCardItem } from "./runFinished.js";

export type Reply = Exclude<Inbound, { type: "event" }>;
export type ReplyHandlers = { [K in Reply["type"]]: (m: Extract<Reply, { type: K }>) => void };

type RefreshReply = Extract<Inbound, { type: "models.refresh.result" }>;

function refreshSummary(m: RefreshReply): string {
  const fmt = (n: number | undefined, label: string) => (n ? `${n} ${label}${n === 1 ? "" : "s"}` : "");
  const parts = [
    m.added?.length ? `+${m.added.length} agent${m.added.length === 1 ? "" : "s"}` : "",
    m.removed?.length ? `${m.removed.length} removed` : "",
    fmt(m.disabledChannels?.length, "channel disabled"),
    fmt(m.removedChannels?.length, "channel removed"),
    fmt(m.unreachable?.length, "channel unreachable"),
    fmt(m.reprobed?.length, "larger window"),
    m.capsUpdated?.length ? `${m.capsUpdated.length} caps refreshed` : "",
    fmt(m.requalified?.length, "re-qualified"),
  ].filter(Boolean);
  return `models refresh: ${parts.length ? parts.join(", ") : "agents up to date"}`;
}

type HistoryPlan = { goal?: string; status?: string; active?: boolean; milestones?: { id: string; title: string; status: string; checkpoint?: string }[] };

/** P3: a plan whose every milestone is terminal is settled, no matter what its stored status says
 *  (a stale `paused` with a failed milestone is the stuck-card repro) — it loads inactive, so the
 *  caller renders it as a transcript card only. Zero milestones mounts nothing (no stuck live
 *  empty card, no empty transcript card); a pending milestone keeps the plan live for Resume. */
function loadPlanState(p?: HistoryPlan): PlanState | undefined {
  const ms = (p?.milestones ?? []).map((x) => ({ id: x.id, title: x.title, status: (x.status === "done" ? "done" : x.status === "failed" ? "failed" : "pending") as "done" | "failed" | "pending", checkpoint: x.checkpoint }));
  if (!p || ms.length === 0) return undefined;
  const settled = ms.every((x) => x.status === "done" || x.status === "failed");
  return {
    goal: p.goal,
    active: !settled && (p.active ?? (p.status === "active" || p.status === "paused")),
    milestones: ms,
  };
}

export class StoreReplies {
  constructor(private readonly host: Pick<HandlerHost, "getState" | "patch" | "post" | "nextItemSeq" | "nextInsertSeq" | "requestConfig">) {}

  private replyHandlers: ReplyHandlers = {
    config: (m) => this.patch({ config: { files: m.files, summary: m.summary, errors: m.errors, secrets: m.secrets }, lastError: undefined, ...(this.state.qualDone ? { qualDone: undefined } : {}) }),
    "channel.test.result": (m) =>
      this.patch({ channelTest: { ...this.state.channelTest, [m.channelId]: { ok: m.ok, models: m.models, error: m.error, reasoning: m.reasoning } } }),
    "channel.probe.result": (m) =>
      this.patch({
        probeResults: {
          ...this.state.probeResults,
          [`${m.channelId}:${m.model}`]: { ok: m.ok, caps: m.caps, probedAt: m.probedAt, cached: m.cached, catalog: m.catalog, error: m.error },
        },
      }),
    "chat.send.result": () => {},
    "chat.steer.result": () => {},
    "history.sessions": (m) => this.patch({ sessions: m.sessions }),
    "slash.commands": (m) => this.patch({ slashCommands: m.commands }),
    "history.messages": (m) => this.onHistoryMessages(m),
    insertText: (m) => this.patch({ composerInsert: { text: m.text, seq: this.host.nextInsertSeq() } }),
    ready: () => {},
    "sidecar.ready": () => this.onSidecarReady(),
    "permissions.bypass.result": (m) => this.onBypass(m.on),
    "setup.probe.result": (m) => {
      const { type: _t, ...snap } = m;
      this.patch({ smoke: snap });
    },
    "setup.session.result": (m) => this.patch({ setupPhase: m.phase }),
    "setup.session.addChannel.result": (m) => this.onChannelResult(m),
    "setup.session.removeChannel.result": (m) => this.onChannelResult(m),
    "setup.review.result": (m) => this.onReviewResult(m),
    "setup.approve.result": (m) => {
      this.patch({ setupSaved: m.ok, setupError: m.error });
      this.host.post({ type: "config.get" });
    },
    "setup.undo.result": (m) => {
      this.patch({ setupSaved: false, setupError: m.error });
      this.host.post({ type: "config.get" });
    },
    "setup.qualify.result": (m) => {
      const k = `${m.channel}:${m.model}`;
      this.patch({ qualResults: { ...this.state.qualResults, [k]: { agent: m.agent, function: m.function, error: m.error } } });
      if (!this.state.qualBusy) return; // stray/duplicate result (e.g. a single Qualify after the bulk): record only, don't touch the latch
      this.onQualifyBulk(k);
    },
    "integrations.atlassian.status.result": (m) => this.patch({ atlassianSites: m.sites }),
    "integrations.atlassian.connect.result": (m) => this.onAtlassianResult(m),
    "integrations.atlassian.disconnect.result": (m) => this.onAtlassianResult(m),
    "integrations.atlassian.readEnv.result": (m) =>
      this.patch({ atlassianEnv: { found: m.found, site: m.site, email: m.email, hasToken: m.hasToken, missing: m.missing, error: m.error } }),
    "setup.recommend.result": (m) => this.onRecommendResult(m),
    "models.refresh.result": (m) => this.onRefreshResult(m),
    error: (m) => this.onErrorReply(m),
  };

  private get state(): State {
    return this.host.getState();
  }
  private patch(p: Partial<State>): void {
    this.host.patch(p);
  }

  /** Bulk in flight: drop the key from the pending list (duplicates only re-record); stray pairs (not in the bulk) never touch the counter or the success line. */
  private onQualifyBulk(k: string): void {
    const wasBulk = (this.state.qualPending ?? []).includes(k);
    const done = wasBulk && !(this.state.qualDone ?? []).includes(k) ? [...(this.state.qualDone ?? []), k] : this.state.qualDone;
    const pending = this.state.qualPending?.filter((x) => x !== k);
    if (pending === undefined) {
      const left = (this.state.qualRemaining ?? 1) - 1;
      this.settleQualify(done, left);
      return;
    }
    const finished = !pending.length;
    this.patch({
      qualDone: done,
      ...(finished
        ? { qualBusy: false, qualRemaining: undefined, qualPending: undefined, qualTotal: undefined }
        : { qualRemaining: pending.length, qualPending: pending }),
    });
    if (finished) this.host.requestConfig(); // bulk finished: the config reply clears the success line
  }

  /** Legacy bulk latch without a pending list: count down the counter, releasing it on zero. */
  private settleQualify(done: string[] | undefined, left: number): void {
    this.patch({ qualDone: done, ...(left > 0 ? { qualRemaining: left } : { qualBusy: false, qualRemaining: undefined }) });
  }

  onReply(m: Reply): void {
    if (!Object.hasOwn(this.replyHandlers, m.type)) return;
    (this.replyHandlers[m.type] as (m: Reply) => void)(m);
  }

  /** Bypass toggled: patch the flag; turning it on auto-approves (once) every pending approval. */
  private onBypass(on: boolean): void {
    const pending = this.host.getState().approvals;
    this.host.patch(on ? { bypass: on, approvals: [] } : { bypass: on });
    if (on) for (const a of pending) this.host.post({ type: "chat.approve", approvalId: a.approvalId, grant: "once" });
  }
  private onChannelResult(m: { ok: boolean; error?: string }): void {
    this.patch({ setupChannelError: m.ok ? undefined : (m.error ?? "could not change the channel") });
    this.host.post({ type: "config.get" });
  }

  private onAtlassianResult(m: { ok: boolean; sites?: AtlassianSiteStatus[]; error?: string }): void {
    this.patch({
      atlassianBusy: false,
      atlassianSites: m.sites ?? this.state.atlassianSites,
      atlassianError: m.ok ? undefined : (m.error ?? "the connection failed"),
    });
  }

  private onReviewResult(m: Extract<Reply, { type: "setup.review.result" }>): void {
    if (m.token) this.host.post({ type: "setup.approve", token: m.token });
    else this.patch({ setupError: m.error ?? "review failed" });
  }

  private onRecommendResult(m: Extract<Reply, { type: "setup.recommend.result" }>): void {
    if (m.ok)
      return this.patch({
        recommendBusy: false,
        recommendation: { assignments: m.assignments ?? [], researcher: m.researcher, unfilled: m.unfilled, dropped: m.dropped },
        recommendError: undefined,
      });
    this.patch({ recommendBusy: false, recommendation: undefined, recommendError: m.error ?? "recommendation failed" });
  }

  private onRefreshResult(m: Extract<Reply, { type: "models.refresh.result" }>): void {
    this.patch({
      refreshBusy: false,
      refreshSummary: m.ok ? refreshSummary(m) : undefined,
      lastError: m.ok ? this.state.lastError : (m.error ?? "models refresh failed"),
    });
    this.host.post({ type: "config.get" });
  }

  /** Sidecar link came up after this panel loaded: clear the start error and re-run the load-time requests. */
  private onSidecarReady(): void {
    // A restart also kills any in-flight qualify: drop the latch so the UI can't stay stuck "Re-qualifying".
    this.patch({ lastError: undefined, questions: [], approvals: [], refreshBusy: false, busyRunId: undefined, qualBusy: false, qualPending: undefined, qualRemaining: undefined, qualTotal: undefined, qualDone: undefined });
    this.host.post({ type: "ready" });
    this.host.post({ type: "permissions.bypass" });
    this.host.post({ type: "slash.list" });
    this.host.post({ type: "config.get" });
  }

  private onErrorReply(m: Extract<Reply, { type: "error" }>): void {
    this.patch({
      lastError: m.message,
      items: [...this.state.items, { id: `sys${this.host.nextItemSeq()}`, role: "system" as const, text: `error: ${m.message}`, activity: [] }],
    });
  }

  private onHistoryMessages(m: { sessionId: string; messages: StoredMessage[]; plan?: { goal?: string; status?: string; active?: boolean; milestones?: { id: string; title: string; status: string; checkpoint?: string }[] } }): void {
    const items = m.messages.map((msg: StoredMessage): ChatItem => {
      const guided = msg.role === "user" && msg.content.startsWith(STEWART_GUIDANCE_MARKER);
      return {
        id: `h${this.host.nextItemSeq()}`,
        role: msg.role === "tool" ? "system" : msg.role,
        text: msg.role === "tool" ? `⚙ ${msg.content}` : guided ? msg.content.slice(STEWART_GUIDANCE_MARKER.length) : msg.content,
        images: msg.images,
        activity: (msg.toolCalls ?? []).map((tc) => ({ kind: "tool", text: tc.name })),
        ...(guided ? { guidance: true } : {}),
      };
    });
    const plan = loadPlanState(m.plan);
    this.patch({
      items: plan && !plan.active ? [...items, planCardItem(plan, this.host.nextItemSeq())] : items,
      sessionId: m.sessionId,
      historyOpen: false,
      view: "chat",
      tasks: [],
      tasksAnchor: undefined,
      cost: undefined,
      busyRunId: undefined,
      plan: plan?.active ? plan : undefined,
    });
  }
}
