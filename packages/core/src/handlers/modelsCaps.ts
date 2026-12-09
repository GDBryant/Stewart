import type { ModelCaps } from "@stewart/models";
import { mergeCapsRecord, userCaps } from "@stewart/models";
import type { ManagedChannel } from "@stewart/channels";
import { errorMessage } from "@stewart/kernel";
import type { CoreCtx, ProjectCtx } from "./types.js";

type CapsEnv = { core: CoreCtx; log: (line: string) => void };

/** A model pair whose caps refresh touched. */
export interface CapResult {
  channel: string;
  model: string;
  changed: boolean;
}

/**
 * Cheap caps refresh during refresh-agents: for each agent's model on a reachable channel, run
 * `probeCaps` plus the context-window fold (the oversized request is spent only when nobody —
 * user config or probe — set a window), then fold the fresh probe under the user `modelCaps`
 * (user values win) into the live config, the channel cfg and the probe cache (surviving reloads).
 * Per-model failures are captured and skipped. Returns the pairs whose caps actually changed.
 */
export async function refreshCaps(core: CoreCtx, ctx: ProjectCtx, pairs: { channel: string; model: string }[]): Promise<CapResult[]> {
  const out: CapResult[] = [];
  const env: CapsEnv = { core, log: (line: string) => ctx.host.log(line) };
  for (const p of pairs) {
    const mc = core.channelService.get(p.channel);
    const ch = ctx.config.channels.find((c) => c.id === p.channel);
    if (!mc || !ch) continue;
    const changed = await refreshOne(env, mc, ch, p.model);
    if (changed) out.push({ channel: p.channel, model: p.model, changed: true });
  }
  return out;
}

/** Probe + window fold for one (channel, model), then fold the result into the live cfg, the channel cfg and the probe cache. */
async function refreshOne(env: CapsEnv, mc: ManagedChannel, ch: { id: string; modelCaps?: Record<string, Partial<ModelCaps>> }, model: string): Promise<boolean> {
  let caps: Partial<ModelCaps>;
  try {
    caps = await mc.probeCaps(model);
  } catch (e) {
    env.log(`caps refresh: ${ch.id}/${model} probe failed: ${errorMessage(e)}`);
    return false;
  }
  caps = await foldContextWindow(env, mc, { ...ch, model }, caps);
  const changed = mergeCapsRecord(ch, model, caps); // ch is the live channel row, so the fold reaches the in-memory config
  mergeCapsRecord(mc.cfg as { modelCaps?: Record<string, Partial<ModelCaps>> }, model, caps);
  env.core.probeCache.set(`${ch.id}:${model}`, { caps, probedAt: env.core.clock.now() });
  return changed;
}

/** Spend the oversized context-window request only when neither the user config nor the probe set a window. */
async function foldContextWindow(env: CapsEnv, mc: ManagedChannel, ref: { modelCaps?: Record<string, Partial<ModelCaps>>; model: string }, caps: Partial<ModelCaps>): Promise<Partial<ModelCaps>> {
  if (caps.contextTokens !== undefined || userCaps(ref, ref.model).contextTokens !== undefined || !mc.adapter?.probeContextWindow) return caps;
  const secret = mc.cfg.secretRef ? env.core.secretValues.get(mc.cfg.secretRef) : undefined;
  const window = await mc.adapter.probeContextWindow(mc.cfg, secret, ref.model).catch((e) => {
    env.log(`caps refresh: ${ref.model} window probe failed: ${errorMessage(e)}`);
    return undefined;
  });
  return window === undefined ? caps : { ...caps, contextTokens: window };
}
