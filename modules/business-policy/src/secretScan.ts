import { credentialKey, secretValue } from "./secretKeys.js";
import type { AssignmentContext, Detection, ParsedValue, Span } from "./secretTypes.js";
import { SECRET_ASSIGNMENT, UNINSPECTABLE_INPUT } from "./secretTypes.js";
import type { TextFormat } from "./types.js";

const MAX_INPUT = 2_000_000;
const ASSIGN = /(?<![\w$])(["']?[A-Za-z][A-Za-z0-9_.-]*["']?)\s*([:=])/g;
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
  ["credentials in URL", /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]+@/gi],
];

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

function lineStart(text: string, at: number): number {
  return text.lastIndexOf("\n", Math.max(0, at - 1)) + 1;
}

function lineEnd(text: string, at: number): number {
  const n = text.indexOf("\n", at);
  return n < 0 ? text.length : n;
}

function skipInline(text: string, at: number): number {
  let i = at;
  while (text[i] === " " || text[i] === "\t") i++;
  return i;
}

function skipSplitValue(text: string, at: number, format: TextFormat): number {
  if (format === "env" || format === "properties" || format === "ini") return skipInline(text, at);
  let i = at;
  while (/[\s]/.test(text[i] ?? "")) i++;
  return i;
}

function quotedEnd(text: string, at: number, quote: string): number {
  let escaped = false;
  for (let i = at + 1; i < text.length; i++) {
    const ch = text[i];
    if (escaped) escaped = false;
    else if (ch === "\\") escaped = true;
    else if (ch === quote) return i + 1;
  }
  return text.length;
}

function indentation(line: string): number {
  return line.length - line.trimStart().length;
}

function yamlBlockEnd(text: string, at: number, keyIndent: number): number {
  let pos = lineEnd(text, at) + 1;
  let end = lineEnd(text, at);
  while (pos < text.length) {
    const stop = lineEnd(text, pos);
    const line = text.slice(pos, stop);
    if (line.trim() && indentation(line) <= keyIndent) break;
    if (line.trim()) end = stop;
    pos = stop + 1;
  }
  return end;
}

function unquotedEnd(text: string, at: number, format: TextFormat): number {
  const end = lineEnd(text, at);
  if (format === "env" || format === "properties" || format === "yaml") {
    const hash = text.indexOf("#", at);
    if (hash >= 0 && hash < end) return hash;
  }
  if (format === "ini") {
    const semi = text.indexOf(";", at);
    if (semi >= 0 && semi < end) return semi;
  }
  return end;
}

function parseValue(text: string, at: number, ctx: AssignmentContext): ParsedValue {
  const start = skipSplitValue(text, at, ctx.format);
  const ch = text[start];
  if (ch === '"' || ch === "'" || ch === "`") {
    const end = quotedEnd(text, start, ch);
    return { raw: text.slice(start + 1, Math.max(start + 1, end - 1)), end, quoted: true };
  }
  if (ctx.format === "yaml" && (ch === "|" || ch === ">")) {
    const end = yamlBlockEnd(text, start, ctx.keyIndent);
    return { raw: text.slice(start, end), end, quoted: false };
  }
  const end = unquotedEnd(text, start, ctx.format);
  return { raw: text.slice(start, end), end, quoted: false };
}

function assignmentContext(text: string, m: RegExpMatchArray, sep: string, format: TextFormat): AssignmentContext {
  const start = m.index ?? 0;
  const ls = lineStart(text, start);
  const le = lineEnd(text, start);
  const line = text.slice(ls, le);
  return { line, sep, format, keyIndent: indentation(line) };
}

function assignmentSpan(text: string, m: RegExpMatchArray, format: TextFormat): Span | undefined {
  const key = (m[1] ?? "").replace(/^["']|["']$/g, "");
  if (!credentialKey(key)) return undefined;
  const sep = m[2] ?? "=";
  const valueAt = (m.index ?? 0) + m[0].length;
  const ctx = assignmentContext(text, m, sep, format);
  const parsed = parseValue(text, valueAt, ctx);
  if (!secretValue(parsed.raw, parsed.quoted, ctx)) return undefined;
  return { start: m.index ?? 0, end: Math.max(parsed.end, valueAt), kind: SECRET_ASSIGNMENT };
}

function pushAssignments(text: string, format: TextFormat, spans: Span[]): void {
  for (const m of text.matchAll(ASSIGN)) {
    const hit = assignmentSpan(text, m, format);
    if (hit) spans.push(hit);
  }
}

/** Linear bounded credential detector; spans are half-open UTF-16 offsets. */
export function detectSecrets(text: string, format: TextFormat): Detection {
  if (text.length > MAX_INPUT) return { uninspectable: UNINSPECTABLE_INPUT };
  const spans: Span[] = [];
  pushKeyBlocks(text, spans);
  pushShapes(text, spans);
  pushAssignments(text, format, spans);
  return { spans };
}
