import type { ManagedChannel } from "@stewart/channels";
import type { ModelInfo } from "@stewart/catalog";
import { CATALOG_UPDATED, lookupModelInfo } from "@stewart/catalog";
import { mergeProbeCaps } from "@stewart/models";
import type { EffectiveConfig } from "@stewart/roles-skills";
import { scanWorkspace, type WorkspaceInfo } from "@stewart/setup";
import { errorMessage } from "@stewart/kernel";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { CoreCtx, ProjectCtx } from "./types.js";

const WS_SCAN_TTL_MS = 24 * 3_600_000;

/** Workspace scan cache (24h TTL) shared by setup.recommend and the task classifier. */
export async function workspaceInfoFor(core: CoreCtx, ctx: ProjectCtx, projectId: string): Promise<WorkspaceInfo | undefined> {
  const hit = core.wsScan.get(projectId);
  if (hit && core.clock.now() - hit.at < WS_SCAN_TTL_MS) return hit.info;
  try {
    const info = await scanWorkspace(ctx.host);
    core.wsScan.set(projectId, { info, at: core.clock.now() });
    return info;
  } catch {
    return undefined;
  }
}

/** Memory-first secret apply: live channels + redaction get it even when the host store is down; persist failure surfaces as an error. */
export async function applyChannelSecret(core: CoreCtx, ctx: ProjectCtx, ref: string, value: string): Promise<void> {
  const v = value.trim();
  if (!v) throw new Error("API key is empty");
  core.secretValues.set(ref, v);
  core.channelService.setSecret(ref, v);
  try {
    await ctx.host.secrets.set(ref, v);
  } catch (e) {
    throw new Error(`key applied for this session but could not be saved to the IDE secret store: ${errorMessage(e)}`);
  }
}

export async function dropChannelSecret(core: CoreCtx, ctx: ProjectCtx, ref: string): Promise<void> {
  core.secretValues.delete(ref);
  core.channelService.setSecret(ref, undefined);
  try {
    await ctx.host.secrets.delete(ref);
  } catch (e) {
    throw new Error(`key removed for this session but could not be deleted from the IDE secret store: ${errorMessage(e)}`);
  }
}

/** User-file item rows preserving unknown fields, else the effective rows materialized (defaults layer). */
export function docItems(ctx: ProjectCtx, file: string, fallback: Record<string, unknown>[]): Record<string, unknown>[] {
  const doc = parseYaml(ctx.userLayer[file] ?? "") as { items?: unknown } | null;
  return Array.isArray(doc?.items) ? (doc.items as Record<string, unknown>[]) : fallback;
}

/** Write `items` to a user file (SelfWriteGuard recorded) only when `changed`. */
export async function writeItems(core: CoreCtx, file: string, items: Record<string, unknown>[], changed: boolean): Promise<void> {
  if (!changed) return;
  const yaml = stringifyYaml({ version: 1, items });
  core.userGuard.recordWrite(file, yaml);
  await core.deps.userConfig.write(file, yaml);
}

export function applyProbes(core: CoreCtx, config: EffectiveConfig): EffectiveConfig {
  for (const ch of config.channels) {
    for (const [key, entry] of core.probeCache.entries()) {
      if (!key.startsWith(`${ch.id}:`)) continue;
      const model = key.slice(ch.id.length + 1);
      ch.modelCaps[model] = mergeProbeCaps(ch.modelCaps[model], entry.caps);
    }
  }
  fillWindows(core, config);
  return config;
}

/** Per channel `modelCaps` object: the models whose window came from the bundled catalog (a live list may still replace it). */
const catalogFilled = new WeakMap<object, Set<string>>();

/**
 * Fill a window nobody set: user config and probes (merged above) win, then the cached live /models
 * window, then the bundled catalog. Ollama is skipped: its server-side `numCtx` is the real window.
 * `late` (a live list that arrived after the first fill) may replace a catalog-sourced value, never a user/probe one.
 */
function fillWindows(core: CoreCtx, config: EffectiveConfig, late = false): void {
  for (const ch of config.channels) {
    if (ch.type === "ollama") continue;
    const models = new Set([...Object.keys(ch.modelCaps), ...config.agents.filter((a) => a.channel === ch.id).map((a) => a.model)]);
    const fromCatalog = catalogFilled.get(ch.modelCaps) ?? new Set<string>();
    catalogFilled.set(ch.modelCaps, fromCatalog);
    for (const model of models) fillWindow(ch, model, { liveWindow: core.priceCache.get(ch.id)?.[model]?.contextTokens, replaceable: late && fromCatalog.has(model) }, fromCatalog);
  }
}

function fillWindow(ch: EffectiveConfig["channels"][number], model: string, { liveWindow, replaceable }: { liveWindow: number | undefined; replaceable: boolean }, fromCatalog: Set<string>): void {
  if (ch.modelCaps[model]?.contextTokens !== undefined && !replaceable) return;
  const window = liveWindow ?? lookupModelInfo(ch.type, model)?.contextTokens;
  if (window === undefined) return;
  (ch.modelCaps[model] ??= {}).contextTokens = window;
  if (liveWindow === undefined) fromCatalog.add(model);
  else fromCatalog.delete(model);
}

/** Best-effort: fetch each channel's live /models list once, then re-fold windows into every project's config. */
export async function primePriceCache(core: CoreCtx, projectConfigs: EffectiveConfig[]): Promise<void> {
  const ids = new Set(projectConfigs.flatMap((c) => c.channels.map((ch) => ch.id)));
  await Promise.all([...ids].map(async (id) => {
    const ch = core.channelService.get(id);
    if (ch && !core.priceCache.has(id)) core.priceCache.set(id, await ch.priceList().catch(() => undefined));
  }));
  for (const c of projectConfigs) fillWindows(core, c, true);
}

/** Merge qualification records into one model's caps on a caps-carrying object (channel def or channel cfg). */
export function mergeQualified(target: { modelCaps: Record<string, { qualified?: Record<string, unknown> }> }, model: string, q: Record<string, unknown>): void {
  const caps = (target.modelCaps[model] ??= {});
  caps.qualified = { ...caps.qualified, ...q };
}

/**
 * Merge, don't shadow: the window always comes from the live list when present; the price from the live list
 * only when it actually has one (an absent live price is unknown, never free) — otherwise the bundled catalog
 * price still applies. `source` names the price tier.
 */
export async function catalogFor(core: CoreCtx, ch: ManagedChannel, model: string): Promise<(ModelInfo & { source: string }) | undefined> {
  if (!core.priceCache.has(ch.cfg.id)) {
    core.priceCache.set(ch.cfg.id, await ch.priceList().catch(() => undefined));
  }
  const live = core.priceCache.get(ch.cfg.id)?.[model];
  const info = lookupModelInfo(ch.cfg.type, model);
  if (live?.inPerMTok !== undefined) return { ...info, ...live, source: "live" };
  if (live) return { ...info, ...(live.contextTokens !== undefined ? { contextTokens: live.contextTokens } : {}), source: info ? `catalog ${CATALOG_UPDATED}` : "unpriced" };
  return info ? { ...info, source: `catalog ${CATALOG_UPDATED}` } : undefined;
}
