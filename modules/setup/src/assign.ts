import { qualPassed } from "@stewart/models";
import { effectiveSize, type Candidate, type Profile, type RoleMeta, type ScoredAssignment, type Unfilled } from "./assignTypes.js";
import { capabilityScore, contextScore, score, sizeScore } from "./assignScore.js";
import type { SetupContext } from "./setupContext.js";

const LEAD_LIKE: Profile = { needs: { tools: true }, minCtx: 16384, minSizeB: 7, wantsCoder: true, wantsReasoning: true, latency: "interactive", typicalTurns: [5, 40], needsEdit: true, minToolReliability: 0.67, costSensitivity: "medium" };

export const ROLE_PROFILES: Record<string, Profile> = {
  lead: { ...LEAD_LIKE, longContext: true, strongFallback: true },
  explorer: LEAD_LIKE,
  reviewer: { ...LEAD_LIKE, costSensitivity: "low" },
  planner: { ...LEAD_LIKE, costSensitivity: "low" },
  interrogator: { ...LEAD_LIKE, costSensitivity: "low" },
  "spec-writer": { ...LEAD_LIKE, costSensitivity: "low" },
  investigator: { ...LEAD_LIKE, costSensitivity: "low" },
  builder: { ...LEAD_LIKE, wantsReasoning: false, cheap: true, costSensitivity: "high" },
  documenter: { needs: { tools: true }, minCtx: 16384, cheap: true, latency: "interactive", typicalTurns: [2, 15], costSensitivity: "high" },
  /** Scripted health batches run many at once: small, fast, cheap; tools still required for CodeMetrics/ReadFile. */
  auditor: { needs: { tools: true }, minCtx: 32768, cheap: true, latency: "batch", typicalTurns: [2, 15], minToolReliability: 0.5, costSensitivity: "high", parallelism: "high" },
};

const DEFAULT_PROFILE: Profile = { needs: { tools: true }, latency: "interactive", typicalTurns: [1, 10], costSensitivity: "medium" };

function eligible(c: Candidate, p: Profile): string | undefined {
  return capabilityRefusal(c, p) ?? perfRefusal(c, p) ?? qualRefusal(c, p) ?? contextRefusal(c, p);
}

/** A model only gets work it passed a test for: a missing record refuses like a failed one (runtime does the same). */
function qualRefusal(c: Candidate, p: Profile): string | undefined {
  const kind = p.kind ?? "agent";
  const q = c.caps.qualified?.[kind];
  if (qualPassed(q)) return undefined;
  if (q?.passed === false) return `failed ${kind} qualification`;
  if (q?.passed === true) return "qualification out of date";
  return `not qualified as ${kind}`;
}

function contextRefusal(c: Candidate, p: Profile): string | undefined {
  const ctx = c.caps.numCtx ?? c.caps.contextTokens ?? c.caps.qualified?.agent?.context;
  if (p.hardMinCtx && ctx !== undefined && ctx < p.hardMinCtx) return `context ${ctx} < ${p.hardMinCtx}`;
  return undefined;
}

function capabilityRefusal(c: Candidate, p: Profile): string | undefined {
  if (p.needs?.tools && c.caps.tools === "none") return "no tool support";
  if (p.needs?.vision && c.caps.vision !== true) return "no vision";
  if (p.needs?.imageGen && c.caps.imageGen !== true) return "no image generation";
  return undefined;
}

function perfRefusal(c: Candidate, p: Profile): string | undefined {
  const perf = c.caps.perf;
  if (p.needsEdit && perf?.editOk === false) return "failed edit bench";
  if (p.minToolReliability !== undefined && perf?.toolReliability !== undefined && perf.toolReliability < p.minToolReliability) {
    return `tool reliability ${perf.toolReliability} < ${p.minToolReliability}`;
  }
  return undefined;
}

/** Why the candidate fails the role's hard requirements (kind, needs, qualification), or undefined when it meets them. */
export function hardRequirementRefusal(role: string, c: Candidate, meta?: RoleMeta): string | undefined {
  return eligible(c, profileFor(role, meta));
}

/** True when the candidate meets the role's hard requirements. */
export function meetsHardRequirements(role: string, c: Candidate, meta?: RoleMeta): boolean {
  return hardRequirementRefusal(role, c, meta) === undefined;
}

/**
 * Deterministic best-match of candidates to roles. Hard requirements filter; soft weights rank.
 * A role nobody can fill is reported in `unfilled` instead of getting a bad model.
 */
export function scoreAssignments(
  roleIds: string[],
  candidates: Candidate[],
  ctx?: SetupContext,
  roleMeta: Record<string, { kind?: "agent" | "function"; needs?: { vision?: boolean; minContext?: number } }> = {},
): { assignments: ScoredAssignment[]; unfilled: Unfilled[] } {
  const assignments: ScoredAssignment[] = [];
  const unfilled: Unfilled[] = [];
  const uses = new Map<string, number>();
  for (const role of roleIds) {
    const p = profileFor(role, roleMeta[role]);
    const { best, reasons } = bestFor(p, candidates, ctx, uses);
    if (!best) {
      unfilled.push({ role, reason: unfilledReason(candidates, reasons) });
      continue;
    }
    const key = `${best.c.channel}:${best.c.model}`;
    uses.set(key, (uses.get(key) ?? 0) + 1);
    assignments.push({ ...toAssignment(role, best), secondary: proposeSecondary(p, candidates, best.c) });
  }
  return { assignments, unfilled };
}

function profileFor(role: string, meta?: RoleMeta): Profile {
  const p: Profile = { ...(ROLE_PROFILES[role] ?? DEFAULT_PROFILE), needs: { ...(ROLE_PROFILES[role] ?? DEFAULT_PROFILE).needs } };
  p.kind = meta?.kind ?? "agent";
  if (meta?.needs?.vision) p.needs = { ...p.needs, vision: true };
  p.hardMinCtx = meta?.needs?.minContext ?? (p.kind === "agent" ? 32_000 : undefined);
  return p;
}

/** Cost bucket for secondary ordering: free/local first, then priced by blended cost, claude-cli last. */
function chainBucket(c: Candidate): number {
  if (c.channelType === "claude-cli") return 2;
  return c.costTier === "free" || c.channelType === "ollama" || c.price?.inPerMTok === 0 ? 0 : 1;
}

/**
 * The role's escalation fallback, or undefined when none qualifies: `strongFallback` profiles (the
 * lead — escalation must reach a more capable model) rank by size + capability + context at
 * quality 1, ties by the cost order; every other role gets the cheapest qualified candidate.
 */
export function proposeSecondary(p: Profile, candidates: Candidate[], chosen: Candidate): { channel: string; model: string } | undefined {
  const kind = p.kind ?? "agent";
  const ok = candidates.filter((c) => qualPassed(c.caps.qualified?.[kind]) && contextRefusal(c, p) === undefined && (c.channel !== chosen.channel || c.model !== chosen.model));
  const cheapFirst = (a: Candidate, b: Candidate) => chainBucket(a) - chainBucket(b) || (a.costBlended ?? Number.MAX_SAFE_INTEGER) - (b.costBlended ?? Number.MAX_SAFE_INTEGER);
  const strength = (c: Candidate) => sizeScore(p, effectiveSize(c), 1).delta + capabilityScore(c, p, 1).delta + contextScore(c, p).delta;
  ok.sort((a, b) => (p.strongFallback ? strength(b) - strength(a) : 0) || cheapFirst(a, b));
  const c = ok[0];
  return c ? { channel: c.channel, model: c.model } : undefined;
}

type Best = { c: Candidate; eff: number; raw: ReturnType<typeof score> };

/** Highest effective score among eligible candidates (ties keep the earlier one); `reasons` collects why the rest were refused. */
function bestFor(p: Profile, candidates: Candidate[], ctx: SetupContext | undefined, uses: Map<string, number>): { best: Best | undefined; reasons: Set<string> } {
  const reasons = new Set<string>();
  let best: Best | undefined;
  for (const c of candidates) {
    const why = eligible(c, p);
    if (why) {
      reasons.add(why);
      continue;
    }
    const raw = score(c, p, ctx);
    const key = `${c.channel}:${c.model}`;
    const eff = raw.score * (1 - 0.05 * (uses.get(key) ?? 0)); // spread across models when near-equal
    if (!best || eff > best.eff) best = { c, eff, raw };
  }
  return { best, reasons };
}

function unfilledReason(candidates: Candidate[], reasons: Set<string>): string {
  return candidates.length ? `no model with: ${[...reasons].map((r) => r.replace(/^no /, "")).join(", ")}` : "no models available";
}

function toAssignment(role: string, best: Best): ScoredAssignment {
  return {
    role,
    channel: best.c.channel,
    model: best.c.model,
    reason: best.raw.why.join(", ") || "best available",
    score: Math.round(best.raw.score * 10) / 10,
    warnings: best.raw.warnings,
    source: "rules",
  };
}
