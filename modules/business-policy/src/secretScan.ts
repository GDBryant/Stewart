import { credentialKey, secretValue } from "./secretKeys.js";
import type { AssignmentContext, Detection, ParsedValue, Span } from "./secretTypes.js";
import { SECRET_ASSIGNMENT, UNINSPECTABLE_INPUT } from "./secretTypes.js";
import type { TextFormat } from "./types.js";

const MAX_INPUT = 2_000_000;
const MAX_CANDIDATES = 400_000;
const ASSIGN = /(?<![\w$.])(?<![\w$.]-)(["']?[A-Za-z][A-Za-z0-9_.-]*["']?)\s*([:=])/g;
const PRIVATE_BEGIN = /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----/g;

const SHAPES: Array<[string, RegExp]> = [
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g],
  ["API key (sk-)", /\bsk-[A-Za-z0-9_-]{20,}/g],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["JWT", /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ["bearer token", /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}/g],
  ["authorization header", /\bAuthorization["']?\s*[:=]\s*["']?(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi],
  ["credentials in URL", /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]+@/gi],
];

/** Precomputed positions so per-match line work is O(log n) rather than O(line length). */
interface Doc {
  text: string;
  starts: number[];
  hashes: number[];
  semis: number[];
  lines: Map<number, string>;
}

function positionsOf(text: string, ch: string): number[] {
  const out: number[] = [];
  for (let i = text.indexOf(ch); i >= 0; i = text.indexOf(ch, i + 1)) out.push(i);
  return out;
}

function makeDoc(text: string): Doc {
  const starts = [0, ...positionsOf(text, "\n").map((i) => i + 1)];
  return { text, starts, hashes: positionsOf(text, "#"), semis: positionsOf(text, ";"), lines: new Map() };
}

/** Index of the first element >= at, or arr.length. */
function lowerBound(arr: number[], at: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((arr[mid] ?? 0) < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lineIndex(d: Doc, at: number): number {
  return Math.max(0, lowerBound(d.starts, at + 1) - 1);
}

function lineStart(d: Doc, at: number): number {
  return d.starts[lineIndex(d, at)] ?? 0;
}

function lineEnd(d: Doc, at: number): number {
  const next = d.starts[lineIndex(d, at) + 1];
  return next === undefined ? d.text.length : next - 1;
}

function lineText(d: Doc, at: number): string {
  const ls = lineStart(d, at);
  let line = d.lines.get(ls);
  if (line === undefined) {
    line = d.text.slice(ls, lineEnd(d, at));
    d.lines.set(ls, line);
  }
  return line;
}

function pushShapes(text: string, spans: Span[]): void {
  for (const [kind, re] of SHAPES) {
    for (const m of text.matchAll(re)) spans.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, kind });
  }
}

function pushKeyBlocks(text: string, spans: Span[]): void {
  for (const m of text.matchAll(PRIVATE_BEGIN)) {
    const start = m.index ?? 0;
    const endMarker = `-----END ${m[1]}-----`;
    const close = text.indexOf(endMarker, start + m[0].length);
    spans.push({ start, end: close < 0 ? text.length : close + endMarker.length, kind: "private key block" });
  }
}

function skipInline(text: string, at: number): number {
  let i = at;
  while (text[i] === " " || text[i] === "\t") i++;
  return i;
}

function skipSplitValue(text: string, at: number, format: TextFormat): number {
  if (format === "env" || format === "properties" || format === "ini" || format === "yaml") return skipInline(text, at);
  let i = at;
  while (/[\s]/.test(text[i] ?? "")) i++;
  return i;
}

function quotedEnd(d: Doc, at: number, quote: string): number {
  let escaped = false;
  const limit = quote === "`" ? d.text.length : lineEnd(d, at);
  for (let i = at + 1; i < limit; i++) {
    const ch = d.text[i];
    if (escaped) escaped = false;
    else if (ch === "\\") escaped = true;
    else if (ch === quote) return i + 1;
  }
  return limit;
}

function indentation(line: string): number {
  return line.length - line.trimStart().length;
}

function yamlBlockEnd(d: Doc, at: number, keyIndent: number): number {
  let pos = lineEnd(d, at) + 1;
  let end = lineEnd(d, at);
  while (pos < d.text.length) {
    const stop = lineEnd(d, pos);
    const line = d.text.slice(pos, stop);
    if (line.trim() && indentation(line) <= keyIndent) break;
    if (line.trim()) end = stop;
    pos = stop + 1;
  }
  return end;
}

function firstWithin(positions: number[], at: number, end: number): number {
  const p = positions[lowerBound(positions, at)];
  return p !== undefined && p < end ? p : -1;
}

function unquotedEnd(d: Doc, at: number, format: TextFormat): number {
  const end = lineEnd(d, at);
  if (format === "env" || format === "properties" || format === "yaml") {
    const hash = firstWithin(d.hashes, at, end);
    if (hash >= 0) return hash;
  }
  if (format === "ini") {
    const semi = firstWithin(d.semis, at, end);
    if (semi >= 0) return semi;
  }
  return end;
}

function parseValue(d: Doc, at: number, ctx: AssignmentContext): ParsedValue {
  const start = skipSplitValue(d.text, at, ctx.format);
  const ch = d.text[start];
  if (ch === '"' || ch === "'" || ch === "`") {
    const end = quotedEnd(d, start, ch);
    return { raw: d.text.slice(start + 1, Math.max(start + 1, end - 1)), end, quoted: true };
  }
  if (ctx.format === "yaml" && (ch === "|" || ch === ">")) {
    const end = yamlBlockEnd(d, start, ctx.keyIndent);
    return { raw: d.text.slice(start, end), end, quoted: false };
  }
  const end = unquotedEnd(d, start, ctx.format);
  return { raw: d.text.slice(start, end), end, quoted: false };
}

function assignmentSpan(d: Doc, m: RegExpMatchArray, format: TextFormat): Span | undefined {
  const key = (m[1] ?? "").replace(/^["']|["']$/g, "");
  if (!credentialKey(key)) return undefined;
  const at = m.index ?? 0;
  const line = lineText(d, at);
  const ctx: AssignmentContext = { line, sep: m[2] ?? "=", format, keyIndent: indentation(line) };
  const valueAt = at + m[0].length;
  const parsed = parseValue(d, valueAt, ctx);
  if (!secretValue(parsed.raw, parsed.quoted, ctx)) return undefined;
  return { start: at, end: Math.max(parsed.end, valueAt), kind: SECRET_ASSIGNMENT };
}

/** Returns false when the candidate budget is exhausted. */
function pushAssignments(d: Doc, format: TextFormat, spans: Span[]): boolean {
  let seen = 0;
  for (const m of d.text.matchAll(ASSIGN)) {
    if (++seen > MAX_CANDIDATES) return false;
    const hit = assignmentSpan(d, m, format);
    if (hit) spans.push(hit);
  }
  return true;
}

/** Bounded credential detector; spans are half-open UTF-16 offsets. */
export function detectSecrets(text: string, format: TextFormat): Detection {
  if (text.length > MAX_INPUT) return { uninspectable: UNINSPECTABLE_INPUT };
  const spans: Span[] = [];
  pushKeyBlocks(text, spans);
  pushShapes(text, spans);
  if (!pushAssignments(makeDoc(text), format, spans)) return { uninspectable: UNINSPECTABLE_INPUT };
  return { spans };
}
