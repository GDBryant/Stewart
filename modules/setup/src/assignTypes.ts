import type { ModelCaps } from "@stewart/models";

/** One selectable model with whatever capabilities are known. */
export interface Candidate {
  channel: string;
  channelType: string;
  model: string;
  caps: Partial<ModelCaps>;
  /** USD per MTok (user-set agent.price wins, then live, then catalog). Undefined = unknown. */
  price?: { inPerMTok?: number; outPerMTok?: number };
  costBlended?: number;
  costTier?: "free" | "low" | "mid" | "high";
}

export interface ScoredAssignment {
  role: string;
  channel: string;
  model: string;
  /** Escalation fallback: the lead gets the strongest other qualified candidate, other roles the cheapest. */
  secondary?: { channel: string; model: string };
  reason: string;
  score: number;
  warnings: string[];
  source: "rules";
}

export interface Unfilled {
  role: string;
  reason: string;
}

export interface Profile {
  /** Role kind for qualification records; default agent. */
  kind?: "agent" | "function";
  /** Hard minimum context when known (from role needs). */
  hardMinCtx?: number;
  /** Hard: candidate is ineligible without these. */
  needs?: { tools?: boolean; vision?: boolean; imageGen?: boolean };
  /** Soft requirement: still assignable, but with a warning. */
  minCtx?: number;
  minSizeB?: number;
  wantsReasoning?: boolean;
  wantsCoder?: boolean;
  /** Prefer smaller/faster models. */
  cheap?: boolean;
  /** Long sessions compact often on small windows: score wide context and warn below 64k. */
  longContext?: boolean;
  /** Escalation fallback is the strongest other candidate, not the cheapest (lead only). */
  strongFallback?: boolean;
  /** Does a human wait on this role? Interactive weights speed harder. Default: batch. */
  latency?: "interactive" | "batch";
  /** Expected tool turns, shown to the AI evaluator. */
  typicalTurns?: [number, number];
  /** Requires a passing edit bench when measured. */
  needsEdit?: boolean;
  /** Hard filter when perf is known, warning when unknown. */
  minToolReliability?: number;
  /** How hard the cost penalty weighs. Default: medium. */
  costSensitivity?: "low" | "medium" | "high";
  /** Many instances at once → prefer cheap/fast. */
  parallelism?: "high" | "low";
}

/** The role's declared kind and needs (from roles.yaml). */
export type RoleMeta = { kind?: "agent" | "function"; needs?: { vision?: boolean; minContext?: number } };

/** Parameter count in billions from a model name (`gemma4:e4b` → 4, `qwen3:30b-a3b` → 30). */
export function modelSizeB(name: string): number | undefined {
  const m = /(?:^|[^a-z0-9])e?(\d+(?:\.\d+)?)b(?![a-z])/i.exec(name);
  return m ? Number(m[1]) : undefined;
}

export function effectiveSize(c: Candidate): number | undefined {
  const s = modelSizeB(c.model);
  if (s !== undefined) return s;
  // Hosted models without a size in the name are assumed large; local ones unknown.
  return c.channelType === "ollama" ? undefined : 70;
}
