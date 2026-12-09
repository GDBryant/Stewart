import { userCaps, type ModelCaps } from "@stewart/models";
import { BENCH_VERSION, benchModel } from "@stewart/setup";
import { errorMessage, type HostPort } from "@stewart/kernel";
import type { CoreCtx } from "./types.js";
import { applyProbes, catalogFor } from "./util.js";

export async function handleChannelTest(core: CoreCtx, params: unknown): Promise<unknown> {
  const p = params as { projectId: string; channelId: string };
  const ch = core.channelService.get(p.channelId);
  if (!ch) return { ok: false, error: "channel not configured or disabled" };
  try {
    const models = await ch.listModels();
    const reasoning = await cursoryReasoningCheck(core, ch, { projectId: p.projectId, channelId: p.channelId, models });
    return reasoning ? { ok: true, models, reasoning } : { ok: true, models };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/**
 * One probeCaps call on the first listed model for openai-compatible channels: the probe's reasoning half
 * suggests a request field when the channel has none, or verifies the configured one. Never fails the test.
 */
async function cursoryReasoningCheck(core: CoreCtx, ch: ProbeChannel, o: { projectId: string; channelId: string; models: string[] }): Promise<{ suggest?: string; control?: boolean } | undefined> {
  const cfg = core.ctx(o.projectId).config.channels.find((c) => c.id === o.channelId);
  if (!cfg || cfg.type !== "openai-compatible" || !o.models.length) return undefined;
  try {
    const caps = await ch.probeCaps(o.models[0]);
    const out: { suggest?: string; control?: boolean } = {};
    if (caps.reasoningSuggest !== undefined) out.suggest = caps.reasoningSuggest;
    if (caps.reasoningControl !== undefined) out.control = caps.reasoningControl;
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

export async function handleChannelProbe(core: CoreCtx, params: unknown): Promise<unknown> {
  const p = params as { projectId: string; channelId: string; model: string; force?: boolean; bench?: boolean };
  const ctx = core.ctx(p.projectId);
  const ch = core.channelService.get(p.channelId);
  if (!ch) return { ok: false, error: "channel not configured or disabled" };
  const cacheKey = `${p.channelId}:${p.model}`;
  const hit = core.probeCache.get(cacheKey);
  if (!p.force && hit && (!p.bench || hit.caps.perf?.benchVersion === BENCH_VERSION)) {
    return { ok: true, caps: hit.caps, probedAt: hit.probedAt, cached: true, catalog: await catalogFor(core, ch, p.model) };
  }
  try {
    const caps = await withLiveWindow(core, ch, p.model, await ch.probeCaps(p.model));
    const merged = await withBenchPerf(core, ch, ctx.host, { model: p.model, bench: p.bench, caps, prior: hit?.caps.perf });
    const catalog = await catalogFor(core, ch, p.model);
    const probedAt = core.clock.now();
    core.probeCache.set(cacheKey, { caps: merged, probedAt });
    applyProbes(core, ctx.config);
    return { ok: true, caps: merged, probedAt, cached: false, catalog };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

type ProbeChannel = NonNullable<ReturnType<CoreCtx["channelService"]["get"]>>;

/**
 * OpenAI-compatible adapters declare the model's context window from one oversized prompt; fold it into the
 * probed caps when the probe did not learn one. Never throws: an error or no declared limit leaves the caps
 * untouched, so the window falls back to the catalog/live-list value as before.
 */
async function withLiveWindow(core: CoreCtx, ch: ProbeChannel, model: string, caps: Partial<ModelCaps>): Promise<Partial<ModelCaps>> {
  // A window the user set in modelCaps wins; spend the oversized request only when nobody set one.
  if (caps.contextTokens !== undefined || userCaps(ch.cfg, model).contextTokens !== undefined) return caps;
  if (!ch.adapter.probeContextWindow) return caps;
  const secret = ch.cfg.secretRef ? core.secretValues.get(ch.cfg.secretRef) : undefined;
  try {
    const window = await ch.adapter.probeContextWindow(ch.cfg, secret, model);
    return window === undefined ? caps : { ...caps, contextTokens: window };
  } catch {
    return caps;
  }
}

/** Attaches perf: a fresh bench when requested (skipped for image-gen models), else the prior perf. */
async function withBenchPerf(
  core: CoreCtx,
  ch: ProbeChannel,
  host: HostPort,
  o: { model: string; bench?: boolean; caps: Partial<ModelCaps>; prior: ModelCaps["perf"] | undefined },
): Promise<Partial<ModelCaps>> {
  let perf = o.prior;
  if (o.bench && o.caps.imageGen !== true) {
    perf = await benchModel(ch, o.model, {
      clock: core.clock,
      probe: core.probeLoop,
      onFail: (step, e) => host.log(`bench: ${o.model} ${step} failed: ${errorMessage(e)}`),
    }).catch(() => perf);
  }
  return perf ? { ...o.caps, perf } : o.caps;
}
