import { qualPassed } from "@stewart/models";
import { effectiveSize, type Candidate, type Profile } from "./assignTypes.js";
import type { SetupContext } from "./setupContext.js";

/** Scoring weights for the perf/cost terms; one place so tests can pin them. */
export const SCORE_WEIGHTS = {
  interactiveSpeed: 3,
  batchSpeed: 1,
  costPerTier: { low: 1, medium: 2, high: 4 },
  reliability: 2,
  edit: 1.5,
  parallelismCost: 1.5,
} as const;

const CODER = /coder|code|devstral|codestral|deepseek|qwen.*instruct/i;

/** One scoring dimension's contribution: score delta plus human-readable reason/warning strings. */
interface Term {
  delta: number;
  why: string[];
  warnings: string[];
}

const term = (delta = 0, why: string[] = [], warnings: string[] = []): Term => ({ delta, why, warnings });

export function sizeScore(p: Profile, size: number | undefined, q: number): Term {
  if (size === undefined) return p.minSizeB ? term(0, [], ["model size unknown"]) : term();
  const sz = Math.min(Math.log2(Math.max(size, 1) / 2), 6);
  const t = p.cheap ? term(3 - Math.abs(sz - 2), ["fast/cheap"]) : term(sz * q);
  if (p.minSizeB && size < p.minSizeB) {
    t.delta -= 4;
    t.warnings.push(`model is ~${size}B; ${p.minSizeB}B+ recommended for this role`);
  }
  return t;
}

export function capabilityScore(c: Candidate, p: Profile, q: number): Term {
  const why: string[] = [];
  let delta = 0;
  if (c.caps.tools === "native") {
    delta += 2;
    why.push("native tools");
  }
  if (p.wantsReasoning && c.caps.reasoning) {
    delta += 3 * q;
    why.push("reasoning");
  }
  if (p.wantsCoder && CODER.test(c.model)) {
    delta += 2 * q;
    why.push("coding model");
  }
  if (p.needs?.vision && c.caps.vision) why.push("vision");
  if (p.needs?.imageGen && c.caps.imageGen) why.push("image generation");
  return term(delta, why);
}

export function contextScore(c: Candidate, p: Profile): Term {
  const numCtx = c.caps.numCtx ?? c.caps.contextTokens ?? c.caps.qualified?.agent?.context;
  if (numCtx === undefined) return term();
  const t = p.minCtx ? (numCtx >= p.minCtx ? term(1) : term(-3, [], [`context ${numCtx} < ${p.minCtx}`])) : term();
  if (!p.longContext) return t;
  t.delta += Math.min(Math.max(Math.log2(numCtx / 32_000), 0), 3);
  if (numCtx < 64_000) t.warnings.push(`context ${numCtx}: long sessions will compact often`);
  return t;
}

function localityScore(c: Candidate): Term {
  return c.channelType === "ollama" ? term(1, ["local/free"]) : term();
}

function perfScore(c: Candidate, p: Profile, speedPriority: number): Term {
  const perf = c.caps.perf;
  const why: string[] = [];
  const warnings: string[] = [];
  let delta = 0;
  if (perf?.tokPerSec !== undefined) {
    const speedTerm = Math.min(Math.max(Math.log2(perf.tokPerSec / 20), -1.5), 2);
    delta += speedTerm * (p.latency === "interactive" ? SCORE_WEIGHTS.interactiveSpeed : SCORE_WEIGHTS.batchSpeed) * (speedPriority / 2);
    why.push(`${Math.round(perf.tokPerSec)} tok/s`);
  }
  if (p.needsEdit) {
    if (perf?.editOk === true) {
      delta += SCORE_WEIGHTS.edit;
      why.push("edit ok");
    } else {
      warnings.push("edit ability not measured");
    }
  }
  if (p.minToolReliability !== undefined) {
    if (perf?.toolReliability === undefined) {
      warnings.push("tool reliability not measured");
    } else {
      delta += SCORE_WEIGHTS.reliability * perf.toolReliability;
      why.push(`tool ${Math.round(perf.toolReliability * 3)}/3`);
    }
  }
  return term(delta, why, warnings);
}

function qualScore(c: Candidate, p: Profile): Term {
  const kind = p.kind ?? "agent";
  const q = c.caps.qualified?.[kind];
  if (qualPassed(q)) return term(2, [`${kind} qualified`]);
  return term(0, [], ["not qualified"]);
}

function costScore(c: Candidate, p: Profile, costPriority: number): Term {
  if (!c.costTier) return term();
  const idx = { free: 0, low: 1, mid: 2, high: 3 }[c.costTier];
  const why = [c.costTier === "free" ? "free" : `${c.costTier} cost`];
  if (idx === 0) return term(0, why);
  const w = SCORE_WEIGHTS.costPerTier[p.costSensitivity ?? "medium"] * (costPriority / 2) * (p.parallelism === "high" ? SCORE_WEIGHTS.parallelismCost : 1);
  return term(-idx * w, why);
}

function hardwareWarnings(c: Candidate, size: number | undefined, sctx?: SetupContext): string[] {
  if (!sctx?.hardware || c.channelType !== "ollama" || size === undefined) return [];
  const need = size * 0.6;
  const budget = sctx.hardware.gpus?.reduce((m, g) => Math.max(m, g.vramGb), 0) || sctx.hardware.ramGb;
  if (need > budget) return [`~${size}B needs ~${Math.round(need)}GB at Q4; ~${Math.round(budget)}GB available`];
  return [];
}

export function score(c: Candidate, p: Profile, sctx?: SetupContext): { score: number; why: string[]; warnings: string[] } {
  const priorities = sctx?.priorities ?? { speed: 2, cost: 2, quality: 2 };
  const q = priorities.quality / 2;
  const size = effectiveSize(c);
  const terms = [
    sizeScore(p, size, q),
    capabilityScore(c, p, q),
    contextScore(c, p),
    localityScore(c),
    perfScore(c, p, priorities.speed),
    costScore(c, p, priorities.cost),
    qualScore(c, p),
  ];
  return {
    score: 10 + terms.reduce((a, t) => a + t.delta, 0),
    why: terms.flatMap((t) => t.why),
    warnings: [...terms.flatMap((t) => t.warnings), ...hardwareWarnings(c, size, sctx)],
  };
}
