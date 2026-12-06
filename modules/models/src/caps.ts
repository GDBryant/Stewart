/** Measured model behaviour from the opt-in bench suite. Absent field = unknown, never zero. */
export interface ModelPerf {
  ttftMs?: number;
  tokPerSec?: number;
  /** 0..1: share of 3 trials that produced a valid tool call on the configured tools path. */
  toolReliability?: number;
  jsonOk?: boolean;
  editOk?: boolean;
  benchedAt: number;
  benchVersion: number;
}

/** native = provider tool calling seen; none = provider says no tools; unknown = not established (qualification decides). */
export type ToolsMode = "native" | "unknown" | "none";

/** Result of one qualification run (CONFORMANCE_VERSION-stamped). */
export interface Qual {
  passed: boolean;
  at: number;
  version: number;
  detail?: string;
  /** Verified minimum context window in tokens (set by the window probe or a known window). */
  context?: number;
}

/** Oldest qualification record version still accepted; older records must be re-run. */
export const QUAL_MIN_VERSION = 2;

/** True when the record qualifies the model now: passed, and not older than the current suite version. */
export function qualPassed(q: Qual | undefined): boolean {
  return q?.passed === true && q.version >= QUAL_MIN_VERSION;
}

export type ModelCaps = {
  tools: ToolsMode;
  vision: boolean;
  /** The channel's engine can set reasoning effort on this model (e.g. claude-cli `--effort`, probed from `claude --help`). */
  effortSupport?: boolean;
  reasoning: boolean;
  /** Probe result: the channel's reasoning field cuts reasoning tokens on this model; false = never send it, undefined = not probed. */
  reasoningControl?: boolean;
  /** Probe result on a channel with no `reasoning` field set: the field that cut reasoning tokens on this model, or `none` when the model reasons and neither candidate did. Advisory only: never written to config. */
  reasoningSuggest?: "reasoning_effort" | "enable_thinking" | "none";
  imageGen: boolean;
  contextTokens: number;
  numCtx?: number;
  perf?: ModelPerf;
  qualified?: { agent?: Qual; function?: Qual };
};

export const DEFAULT_CAPS: ModelCaps = { tools: "unknown", vision: false, reasoning: false, imageGen: false, contextTokens: 32768 };

/** Anything that carries per-model caps (a channel config or a channel definition). */
export interface CapsSource {
  modelCaps?: Record<string, Partial<ModelCaps>>;
}

/** The caps the user set for one model, as written: an absent field means unknown, never a default. */
export function userCaps(source: CapsSource | undefined, model: string): Partial<ModelCaps> {
  return source?.modelCaps?.[model] ?? {};
}

/** Effective caps for one model: `DEFAULT_CAPS` under the user's fields (undefined fields never override). */
export function capsFor(source: CapsSource | undefined, model: string): ModelCaps {
  const out: ModelCaps = { ...DEFAULT_CAPS };
  for (const [k, v] of Object.entries(userCaps(source, model))) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

/** Whether the cost limit can see this agent's spend at all. */
export function isCosting(agent: { billing?: string }): boolean {
  return agent.billing === "reported" || agent.billing === "priced" || agent.billing === undefined;
}

/**
 * Set the model's caps record on a `CapsSource` (a channel config or definition), merging the new
 * fields under the existing record: any recorded field (user-set or an earlier probe) wins, new
 * fields fill gaps. The `qualified` record always survives (probes never report it). Returns true
 * when anything changed; a no-op keeps the record untouched (and absent when it was absent).
 */
export function mergeCapsRecord(source: CapsSource | undefined, model: string, newCaps: Partial<ModelCaps>): boolean {
  if (!source) return false;
  const next: Partial<ModelCaps> = { ...userCaps(source, model) };
  let changed = false;
  for (const [k, v] of Object.entries(newCaps)) {
    if (v === undefined || (next as Record<string, unknown>)[k] !== undefined) continue;
    (next as Record<string, unknown>)[k] = v;
    changed = true;
  }
  if (changed) (source.modelCaps ??= {})[model] = next;
  return changed;
}
