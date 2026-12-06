import { useState } from "preact/hooks";
import type { Store } from "./state.js";
import type { AgentSummary, ChannelSummary } from "./bridge.js";
import { agentCosts } from "./bridge.js";
import { editChannelContext, readChannelContext } from "./ctxEdit.js";
import { Spinner } from "./Busy.js";

/** An agent is unmetered when its billing says so, or when an openai-compatible channel (other than aif) has no billing set. */
export function isUnmeteredAgent(item: AgentSummary, ch: ChannelSummary | undefined): boolean {
  return item.billing === "unmetered" || (!item.billing && ch?.type === "openai-compatible" && ch.id !== "aif");
}

/** Probe advice for a channel with no reasoning field: name the field to set, or warn that reasoning cannot be turned down. */
function ReasoningHint({ suggest }: { suggest: unknown }) {
  if (suggest === "reasoning_effort" || suggest === "enable_thinking") {
    return <span class="badge warn" title={`Set this channel's "reasoning field" to ${suggest} in Settings to cut reasoning on routine turns`}>set reasoning field: {suggest}</span>;
  }
  if (suggest === "none") return <span class="badge warn" title="The model reasons and neither request field reduced it; routine turns stay slow">reasoning not controllable</span>;
  return null;
}

function CapBadges({ caps }: { caps: Record<string, unknown> }) {
  return (
    <>
      {typeof caps.tools === "string" ? <span class="badge">tools:{caps.tools}</span> : null}
      {caps.vision ? <span class="badge">vision</span> : null}
      {caps.reasoning ? <span class="badge">reasoning</span> : null}
      {caps.imageGen ? <span class="badge">imageGen</span> : null}
      <ReasoningHint suggest={caps.reasoningSuggest} />
    </>
  );
}

/** Mirrors `DEFAULT_CONTEXT` (@stewart/models); the webview can't import models without bundling the catalog. */
const DEFAULT_CONTEXT = 32768;
const posNum = (v: unknown): number | undefined => (typeof v === "number" && v > 0 ? v : undefined);

/**
 * Effective context window + its source: the user's own channels.yaml value > probe caps > listed
 * window (live / catalog) > the core-resolved caps > qualification > the default. `configCtx` comes from the
 * raw file because the summary's `modelCaps` already has probe/live/catalog values merged in.
 */
function ctxInfo(
  configCtx: number | undefined,
  resolved: Record<string, unknown>,
  probe: { caps?: Record<string, unknown>; catalog?: { contextTokens?: number; source: string } } | undefined,
  qualCtx: number | undefined,
): { tokens: number; source: string } {
  if (configCtx !== undefined) return { tokens: configCtx, source: "config" };
  const probed = posNum(probe?.caps?.contextTokens);
  if (probed !== undefined) return { tokens: probed, source: "probe" };
  const listed = posNum(probe?.catalog?.contextTokens);
  if (listed !== undefined) return { tokens: listed, source: probe?.catalog?.source === "live" ? "live" : "catalog" };
  const core = posNum(resolved.contextTokens);
  if (core !== undefined) return { tokens: core, source: "resolved" };
  const qual = posNum(qualCtx);
  if (qual !== undefined) return { tokens: qual, source: "qualification" };
  return { tokens: DEFAULT_CONTEXT, source: "default" };
}

function CtxEditor({ channelId, model, current, store, onDone }: { channelId: string; model: string; current: number; store: Store; onDone(): void }) {
  const [draft, setDraft] = useState(String(current));
  const [error, setError] = useState<string>();
  const apply = (tokens: number | null) => {
    const res = editChannelContext(store.state.config?.files["channels.yaml"], channelId, model, tokens);
    if (res.kind === "error") return setError(res.error);
    store.saveFile("channels.yaml", res.yaml);
    store.requestConfig();
    onDone();
  };
  const save = () => {
    const n = Number(draft);
    if (!Number.isInteger(n) || n <= 0) return setError("token count must be a whole number above 0");
    apply(n);
  };
  return (
    <span class="ctx-edit">
      <input type="number" aria-label="context tokens" value={draft} min={1} onChange={(e) => { setDraft(e.currentTarget.value); setError(undefined); }} />
      <button class="small" onClick={save}>Save</button>
      <button class="small" title="Remove the config value so the probed window applies again" onClick={() => apply(null)}>Clear</button>
      {error ? <span class="fail">{error}</span> : null}
    </span>
  );
}

function AgentBadges({ item, ch, channels, caps }: { item: AgentSummary; ch: ChannelSummary | undefined; channels: ChannelSummary[]; caps: Record<string, unknown> }) {
  return (
    <>
      {agentCosts(item, channels) ? <span class="badge warn" title="This agent incurs cost">$ costs</span> : null}
      {isUnmeteredAgent(item, ch) ? <span class="badge warn" title="Spend is not visible to cost limit">unmetered</span> : null}
      <CapBadges caps={caps} />
    </>
  );
}

const qualPass = (q: { passed: boolean; version?: number } | undefined): boolean | undefined =>
  q === undefined ? undefined : q.passed === true && (q.version ?? 2) >= 2;

/**
 * The (channel, model) pairs of agents whose stored qualification is stale — no passing current-version
 * record (missing, failed, or older suite version), mirroring the core refresh's staleness rule.
 * Deduped, first-seen order.
 */
export function staleAgentPairs(agents: AgentSummary[], channels: ChannelSummary[]): { channel: string; model: string }[] {
  const out: { channel: string; model: string }[] = [];
  const seen = new Set<string>();
  for (const a of agents) {
    const caps = channels.find((c) => c.id === a.channel)?.modelCaps?.[a.model] as Record<string, unknown> | undefined;
    const agent = (caps?.qualified as { agent?: { passed: boolean; version?: number } } | undefined)?.agent;
    if (qualPass(agent) === true) continue; // fresh
    const key = `${a.channel}:${a.model}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ channel: a.channel, model: a.model });
    }
  }
  return out;
}

function QualStatus({ qual }: { qual: { agent?: { passed: boolean; version?: number; detail?: string }; function?: { passed: boolean; version?: number; detail?: string }; error?: string } | undefined }) {
  if (!qual) return null;
  if (qual.error) return <span class="fail">✗ {qual.error}</span>;
  const a = qualPass(qual.agent);
  const f = qualPass(qual.function);
  const d = qual.agent?.detail ?? qual.function?.detail;
  return <span class={a === false && f === false ? "fail" : "ok"} title={d}>qual:{a === undefined ? "" : a ? "A✓" : "A✗"}{f === undefined ? "" : f ? " F✓" : " F✗"}</span>;
}

function ProbeStatus({ probe, waiting }: { probe: { ok: boolean; error?: string; cached?: boolean; probedAt?: number } | undefined; waiting: boolean }) {
  if (waiting) return <span class="hint">probing…</span>;
  if (!probe) return null;
  return probe.ok
    ? <span class="ok" title={probe.probedAt ? new Date(probe.probedAt).toLocaleString() : undefined}>✓ probed{probe.cached ? " (cached)" : ""}</span>
    : <span class="fail">✗ {probe.error ?? "probe failed"}</span>;
}

export function AgentExtra({ item, channels, store }: { item: AgentSummary; channels: ChannelSummary[]; store: Store }) {
  const ch = channels.find((c) => c.id === item.channel);
  const probe = store.state.probeResults[`${item.channel}:${item.model}`];
  const staticCaps = (ch?.modelCaps?.[item.model] ?? {}) as Record<string, unknown>;
  const qualStored = (ch?.modelCaps?.[item.model] as Record<string, unknown> | undefined)?.qualified as { agent?: { passed: boolean; version?: number; context?: number }; function?: { passed: boolean; version?: number } } | undefined;
  const merged = { ...staticCaps, ...(probe?.caps ?? {}) };
  const caps = typeof merged.contextTokens === "number" || qualStored?.agent?.context === undefined ? merged : { ...merged, contextTokens: qualStored.agent.context };
  const ctx = ctxInfo(readChannelContext(store.state.config?.files["channels.yaml"], item.channel, item.model), staticCaps, probe, qualStored?.agent?.context);
  const qual = store.state.qualResults[`${item.channel}:${item.model}`] ?? qualStored;
  const [pending, setPending] = useState<{ prev: unknown } | null>(null);
  const waiting = pending !== null && pending.prev === probe;
  const [editing, setEditing] = useState(false);
  return (
    <span class="extra">
      <AgentBadges item={item} ch={ch} channels={channels} caps={caps} />
      {editing ? (
        <CtxEditor channelId={item.channel} model={item.model} current={ctx.tokens} store={store} onDone={() => setEditing(false)} />
      ) : (
        <button class="small" title={`context window: ${ctx.tokens} tokens (source: ${ctx.source})`} onClick={() => setEditing(true)}>
          {Math.round(ctx.tokens / 1000)}k
        </button>
      )}
      <ProbeStatus probe={probe} waiting={waiting} />
      {store.state.qualPending?.includes(`${item.channel}:${item.model}`) ? (
        <span class="hint" role="status"><Spinner /> qualifying…</span>
      ) : (
        <QualStatus qual={qual} />
      )}
      <button class="small" onClick={() => { store.qualifyModel(item.channel, item.model); store.requestConfig(); }}>Qualify</button>
      <button class="small" disabled={waiting} onClick={() => { setPending({ prev: probe }); store.probeModel(item.channel, item.model, true); }}>
        {probe ? "Re-probe" : "Probe"}
      </button>
    </span>
  );
}
