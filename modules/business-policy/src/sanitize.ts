import { detectSecrets } from "./secretScan.js";
import { renderRedacted } from "./secretRender.js";
import type { Detection } from "./secretTypes.js";
import { UNINSPECTABLE_INPUT } from "./secretTypes.js";
import type { CallInspection, SanitizedText, TextFormat } from "./types.js";

const MAX_DEPTH = 32;
const MAX_NODES = 10_000;
const MAX_TEXT = 2_000_000;
const HIT_REASON = "secret-bearing tool call";
const CALL_UNINSPECTABLE = "tool call exceeds the inspection budget";

function labelsOf(d: Detection): string[] {
  if ("uninspectable" in d) return ["uninspectable"];
  return [...new Set(d.spans.map((s) => s.kind))];
}

/** Label-only scan compatibility for the passwords rule. */
export function secretLabels(text: string, format: TextFormat = "unknown"): string[] {
  return labelsOf(detectSecrets(text, format));
}

/** Pure line-level sanitizer: clean, redacted safe text plus safe counts/kinds, or a fixed uninspectable result. */
export function sanitizeText(text: string, format: TextFormat = "unknown"): SanitizedText {
  const d = detectSecrets(text, format);
  if ("uninspectable" in d) return { status: "uninspectable", reason: d.uninspectable };
  if (!d.spans.length) return { status: "clean", text, kinds: [] };
  const rendered = renderRedacted(text, d.spans, format);
  return { status: "redacted", text: rendered.text, count: rendered.count, kinds: labelsOf(d) };
}

interface Walk {
  nodes: number;
  chars: number;
  over: boolean;
  kinds: Set<string>;
}

function note(w: Walk, text: string, format: TextFormat): void {
  const d = detectSecrets(text, format);
  if ("uninspectable" in d) w.over = true;
  else for (const kind of labelsOf(d)) w.kinds.add(kind);
}

function charge(w: Walk, text: string): void {
  w.chars += text.length;
  if (w.chars > MAX_TEXT) w.over = true;
}

function visitString(w: Walk, key: string | undefined, value: string): void {
  charge(w, value);
  if (w.over) return;
  note(w, value, "unknown");
  if (key !== undefined) note(w, `${JSON.stringify(key)}: ${JSON.stringify(value)}`, "json");
}

function visitPrimitive(w: Walk, key: string | undefined, value: unknown): void {
  if (key !== undefined && (typeof value === "number" || typeof value === "boolean" || value === null)) {
    note(w, `${JSON.stringify(key)}: ${JSON.stringify(value)}`, "json");
  }
}

function visit(w: Walk, key: string | undefined, value: unknown, depth: number): void {
  if (depth > MAX_DEPTH || ++w.nodes > MAX_NODES || w.over) {
    w.over = true;
    return;
  }
  if (typeof value === "string") return visitString(w, key, value);
  if (value === null || typeof value !== "object") return visitPrimitive(w, key, value);
  if (Array.isArray(value)) {
    for (const item of value) visit(w, key, item, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    charge(w, k);
    note(w, k, "unknown");
    visit(w, k, v, depth + 1);
  }
}

/** Read-only passwords-only inspection of decoded tool-call arguments (keys plus nested values, never serialized JSON alone). */
export function inspectCall(args: unknown): CallInspection {
  const w: Walk = { nodes: 0, chars: 0, over: false, kinds: new Set() };
  visit(w, undefined, args, 0);
  if (w.over) return { status: "uninspectable", reason: CALL_UNINSPECTABLE };
  if (!w.kinds.size) return { status: "clean" };
  return { status: "hit", reason: HIT_REASON, kinds: [...w.kinds] };
}

export { UNINSPECTABLE_INPUT };
