import type { Bridge, Effort, Inbound } from "./bridge.js";
import { isOpenSegment, nextSegmentId } from "./segments.js";
import { StoreHandlers } from "./stateHandlers.js";
import { ComposerController } from "./composerController.js";
import { Outbox } from "./outbox.js";
import type { ActivityEntry, ChatItem, State, TaskRow } from "./stateTypes.js";

export { MAX_IMAGE_BYTES, MAX_PENDING_IMAGES } from "./stateTypes.js";
export type {
  ActivityEntry,
  ChatItem,
  CostState,
  PendingApproval,
  PendingQuestion,
  State,
  TaskRow,
} from "./stateTypes.js";

type Listener = () => void;

/** Minimal observable store; one instance per webview. */
export class Store {
  state: State = {
    items: [],
    tasks: [],
    approvals: [],
    bypass: false,
    questions: [],
    channelTest: {},
    probeResults: {},
    qualResults: {},
    view: "chat",
    sessions: [],
    slashCommands: [],
    historyOpen: false,
    pendingImages: [],
    draft: "",
    outbox: [],
    atlassianSites: [],
  };
  private listeners = new Set<Listener>();
  private itemSeq = 0;
  private insertSeq = 0;
  private readonly handlers = new StoreHandlers({
    getState: () => this.state,
    patch: (p) => this.patch(p),
    mutateAssistant: (runId, fn) => this.mutateAssistant(runId, fn),
    addActivity: (runId, kind, text) => this.addActivity(runId, kind, text),
    updateActivityAt: (itemId, index, patch) => this.updateActivityAt(itemId, index, patch),
    patchTask: (taskId, update) => this.patchTask(taskId, update),
    requestConfig: () => this.requestConfig(),
    post: (m) => this.bridge.post(m),
    nextItemSeq: () => ++this.itemSeq,
    nextInsertSeq: () => ++this.insertSeq,
  });
  readonly queue = new Outbox({
    getState: () => this.state,
    patch: (p) => this.patch(p),
    post: (m) => this.bridge.post(m),
    nextItemSeq: () => ++this.itemSeq,
    appendUser: (text, images) => this.appendUser(text, images),
  });
  readonly composer = new ComposerController({
    getState: () => this.state,
    patch: (p) => this.patch(p),
    post: (m) => this.bridge.post(m),
    nextItemSeq: () => ++this.itemSeq,
    appendUser: (text, images) => this.appendUser(text, images),
    enqueue: (text, images) => this.queue.enqueue(text, images),
  });

  constructor(private bridge: Bridge) {
    bridge.onMessage((m) => this.onInbound(m));
    bridge.post({ type: "ready" });
    bridge.post({ type: "permissions.bypass" });
    bridge.post({ type: "slash.list" });
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed(): void {
    for (const l of this.listeners) l();
  }
  private patch(p: Partial<State>): void {
    this.state = { ...this.state, ...p };
    this.changed();
  }

  private appendUser(text: string, images?: string[]): void {
    this.patch({
      items: [...this.state.items, { id: `u${++this.itemSeq}`, role: "user", text, images: images?.length ? images : undefined, activity: [] }],
    });
  }

  private onInbound(m: Inbound): void {
    this.handlers.onInbound(m);
    if (m.type === "chat.steer.result") return this.composer.onSteerResult(m);
    if (m.type === "chat.send.result") return this.queue.result(m);
    if (m.type !== "event") return;
    if (m.ev.kind === "run.started") this.queue.runStarted();
    if (m.ev.kind === "run.finished") this.queue.pump();
    if (m.ev.kind === "chat.cleared") {
      this.composer.reset();
      this.queue.clear();
      this.patch({ steerPending: false });
    }
  }

  toggleHistory(): void {
    const historyOpen = !this.state.historyOpen;
    this.patch({ historyOpen });
    if (historyOpen) this.bridge.post({ type: "history.list" });
  }
  openSession(sessionId: string): void {
    if (this.sessionLocked()) return;
    this.bridge.post({ type: "history.load", sessionId });
  }
  deleteSession(sessionId: string): void {
    if (this.state.sessionId === sessionId && this.sessionLocked()) return;
    this.bridge.post({ type: "history.delete", sessionId });
    if (this.state.sessionId === sessionId) this.patch({ sessionId: undefined });
    this.bridge.post({ type: "history.list" });
  }
  sessionLocked(): boolean {
    return !!this.state.busyRunId || !!this.state.outboxSending || this.state.outbox.length > 0;
  }
  newSession(): void {
    if (this.sessionLocked()) return;
    this.patch({ sessionId: undefined, items: [], historyOpen: false, plan: undefined, tasks: [], tasksAnchor: undefined, cost: undefined, questions: [], approvals: [] });
  }
  cancel(): void {
    if (this.state.busyRunId) this.bridge.post({ type: "chat.cancel", runId: this.state.busyRunId });
  }
  resumePlan(): void {
    if (this.state.sessionId) this.bridge.post({ type: "chat.resume", sessionId: this.state.sessionId });
  }
  revert(checkpoint?: string): void {
    if (this.state.sessionId) this.bridge.post({ type: "chat.revert", sessionId: this.state.sessionId, checkpoint });
  }
  openFileDiff(path: string, baseline?: string): void {
    if (this.state.sessionId && baseline) this.bridge.post({ type: "file.diff", sessionId: this.state.sessionId, path, baseline });
  }
  answer(questionId: string, answer: string): void {
    this.bridge.post({ type: "chat.answer", questionId, answer });
    const q = this.state.questions.find((x) => x.questionId === questionId);
    const items = q
      ? [...this.state.items, { id: `qa${++this.itemSeq}`, role: "system" as const, text: "", qa: { question: q.question, answer }, activity: [] }]
      : this.state.items;
    this.patch({ questions: this.state.questions.filter((x) => x.questionId !== questionId), items });
  }
  approve(approvalId: string, grant: "once" | "chat" | "always" | "deny"): void {
    this.bridge.post({ type: "chat.approve", approvalId, grant });
    this.patch({ approvals: this.state.approvals.filter((a) => a.approvalId !== approvalId) });
  }
  toggleBypass(): void {
    this.bridge.post({ type: "permissions.bypass", on: !this.state.bypass });
  }
  loadAtlassianStatus(): void {
    this.patch({ atlassianError: undefined });
    this.bridge.post({ type: "integrations.atlassian.status" });
  }
  connectAtlassian(p: { site: string; email: string; token?: string; tokenFrom?: "env" }): void {
    this.patch({ atlassianBusy: true, atlassianError: undefined });
    this.bridge.post({ type: "integrations.atlassian.connect", ...p });
  }
  disconnectAtlassian(siteRef: string): void {
    this.patch({ atlassianBusy: true, atlassianError: undefined });
    this.bridge.post({ type: "integrations.atlassian.disconnect", siteRef });
  }
  readAtlassianEnv(): void {
    this.bridge.post({ type: "integrations.atlassian.readEnv" });
  }
  requestConfig(): void {
    this.bridge.post({ type: "config.get" });
  }
  saveFile(file: string, yaml: string, layer?: "user" | "project"): void {
    this.bridge.post({ type: "config.set", file, yaml, layer });
  }
  testChannel(channelId: string): void {
    this.bridge.post({ type: "channel.test", channelId });
  }
  refreshModels(): void {
    if (this.state.refreshBusy) return;
    this.patch({ refreshBusy: true, refreshSummary: undefined });
    this.bridge.post({ type: "models.refresh" });
  }
  probeModel(channelId: string, model: string, force = false, bench = false): void {
    this.bridge.post({ type: "channel.probe", channelId, model, force, ...(bench ? { bench: true } : {}) });
  }
  qualifyModel(channel: string, model: string): void {
    this.bridge.post({ type: "setup.qualify", channel, model });
  }
  /** Bulk Re-qualify: setup.qualify per stale (channel, model), latched until every result lands. */
  requalifyAll(stale: { channel: string; model: string }[]): void {
    if (!stale.length || this.state.qualBusy) return;
    this.patch({ qualBusy: true, qualRemaining: stale.length, qualTotal: stale.length, qualPending: stale.map((p) => `${p.channel}:${p.model}`), qualDone: undefined });
    for (const p of stale) this.bridge.post({ type: "setup.qualify", channel: p.channel, model: p.model });
  }
  setSecret(ref: string, value: string): void {
    this.bridge.post({ type: "secret.set", ref, value });
    this.requestConfig();
  }
  deleteSecret(ref: string): void {
    this.bridge.post({ type: "secret.delete", ref });
    this.requestConfig();
  }
  saveSkill(id: string, body: string, description?: string): void {
    this.bridge.post({ type: "skills.save", id, body, description });
    this.requestConfig();
  }
  resetSkill(id: string): void {
    this.bridge.post({ type: "skills.reset", id });
    this.requestConfig();
  }
  openSkill(id: string): void {
    this.bridge.post({ type: "skills.open", id });
  }
  dismissWarnings(): void {
    this.patch({ warningsDismissed: true });
  }
  resetRole(roleId?: string): void {
    this.bridge.post({ type: "roles.reset", roleId });
    this.requestConfig();
  }
  /** Adds the shipped roles missing from the user's roles.yaml. */
  addDefaultRoles(): void {
    this.bridge.post({ type: "roles.addDefaults" });
    this.requestConfig();
  }
  assignAgentToAll(agentId: string, wizard?: boolean): void {
    this.bridge.post(wizard !== undefined ? { type: "roles.assignAgent", agentId, wizard } : { type: "roles.assignAgent", agentId });
    this.requestConfig();
  }
  /** Add a channel through the setup session (so cancel rolls it back and undo restores it); the key goes to the secret store. */
  addSetupChannel(channel: { id: string; type: string; baseUrl?: string; enabled?: boolean }, apiKey?: string): void {
    this.patch({ setupChannelError: undefined });
    this.bridge.post({ type: "setup.session.addChannel", channel, ...(apiKey ? { apiKey } : {}) });
  }
  removeSetupChannel(id: string): void {
    this.patch({ setupChannelError: undefined });
    this.bridge.post({ type: "setup.session.removeChannel", id });
  }
  /** Stage the rendered file set, then review → auto-approve (result arrives as setup.approve.result).
   * `escalation` (loop-guard hand-over) is merged into settings.yaml by the core handler. */
  setupApply(files: Record<string, string>, escalation?: { onLoopGuard: { enabled?: boolean; agent?: string; effort?: Effort } }): void {
    this.patch({ setupSaved: undefined, setupError: undefined });
    this.bridge.post({ type: "setup.session.update", patch: { files, ...(escalation ? { escalation } : {}) } });
    this.bridge.post({ type: "setup.review" });
  }

  setupUndo(): void {
    this.bridge.post({ type: "setup.undo" });
  }

  setWizardOpen(wizardOpen: boolean): void {
    this.patch({ wizardOpen });
    if (wizardOpen) {
      this.patch({ setupSaved: undefined, setupError: undefined });
      this.bridge.post({ type: "setup.session.start" });
    } else {
      this.bridge.post({ type: "setup.session.cancel" });
    }
  }
  startProbe(candidates: { channel: string; model: string }[], evaluator?: { channel: string; model: string }): void {
    this.bridge.post(evaluator ? { type: "setup.probe.start", candidates, evaluator } : { type: "setup.probe.start", candidates });
  }
  cancelProbe(): void {
    this.bridge.post({ type: "setup.probe.cancel" });
  }
  retryProbe(): void {
    this.bridge.post({ type: "setup.probe.retry" });
  }
  recommend(opts?: { mode?: "rules" | "ai"; evaluator?: { channel: string; model: string }; evaluatorAny?: boolean; context?: { priorities?: { speed?: number; cost?: number; quality?: number }; typicalWork?: string }; bench?: boolean; excludeChannels?: string[] }): void {
    if (this.state.recommendBusy) return;
    this.bridge.post(opts ? { type: "setup.recommend", ...opts } : { type: "setup.recommend" });
    this.patch({ recommendBusy: true, recommendError: undefined });
  }
  dismissRecommendation(): void {
    this.patch({ recommendation: undefined });
  }
  setView(view: State["view"]): void {
    this.patch({ view });
    if (view === "settings") this.requestConfig();
  }

  private assistantFor(runId: string): { it: ChatItem; index: number } {
    const items = this.state.items;
    const last = items[items.length - 1];
    if (isOpenSegment(last, runId)) return { it: last, index: items.length - 1 };
    const it: ChatItem = { id: nextSegmentId(items, runId), runId, role: "assistant", text: "", streaming: true, activity: [] };
    this.patch({ items: [...items, it] });
    return { it, index: items.length };
  }

  private patchTask(taskId: string | undefined, update: (t: TaskRow) => Partial<TaskRow>): void {
    this.patch({ tasks: this.state.tasks.map((t) => (t.taskId === taskId ? { ...t, ...update(t) } : t)) });
  }

  private mutateAssistant(runId: string, fn: (it: ChatItem) => void): void {
    fn(this.assistantFor(runId).it);
    this.changed();
  }

  /** Append a step to the assistant turn; returns its item id and index within the activity array. */
  private addActivity(runId: string, kind: string, text: string | (Pick<ActivityEntry, "tool" | "category"> & { text?: string }) = {}): { itemId: string; index: number } {
    const entry: ActivityEntry =
      typeof text === "string"
        ? { kind, text }
        : { kind, text: text.text ?? "", ...(text.tool !== undefined ? { tool: text.tool } : {}), ...(text.category !== undefined ? { category: text.category } : {}) };
    const { it } = this.assistantFor(runId);
    const index = it.activity.length;
    it.activity = [...it.activity, entry];
    this.changed();
    return { itemId: it.id, index };
  }

  /** Patch the step at `index` in place (used by tool.outcome to complete a tool.request step). */
  private updateActivityAt(itemId: string, index: number | undefined, patch: Partial<ActivityEntry>): void {
    if (index === undefined) return;
    const it = this.state.items.find((i) => i.id === itemId);
    if (!it || index < 0 || index >= it.activity.length) return;
    it.activity = it.activity.map((a, i) => (i === index ? { ...a, ...patch } : a));
    this.changed();
  }
}
