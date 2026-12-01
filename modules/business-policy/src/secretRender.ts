import type { Span } from "./secretTypes.js";
import type { TextFormat } from "./types.js";

interface Line {
  start: number;
  contentEnd: number;
  end: number;
  indent: string;
}

function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let pos = 0;
  while (pos < text.length) {
    const nl = text.indexOf("\n", pos);
    const end = nl < 0 ? text.length : nl + 1;
    const contentEnd = nl < 0 ? end : text[nl - 1] === "\r" ? nl - 1 : nl;
    const raw = text.slice(pos, contentEnd);
    out.push({ start: pos, contentEnd, end, indent: raw.match(/^[ \t]*/)?.[0] ?? "" });
    pos = end;
  }
  return out.length ? out : [{ start: 0, contentEnd: 0, end: 0, indent: "" }];
}

function intersects(line: Line, span: Span): boolean {
  return span.start < line.contentEnd && span.end > line.start;
}

function marker(format: TextFormat): string {
  if (format === "env" || format === "yaml" || format === "properties") return "# [Stewart: secret redacted]";
  if (format === "ini") return "; [Stewart: secret redacted]";
  return "[Stewart: secret redacted]";
}

/** Index of the last line starting at or before `at`. */
function lineAt(lines: Line[], at: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((lines[mid]?.start ?? 0) <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function hitLines(lines: Line[], spans: Span[]): Set<number> {
  const hit = new Set<number>();
  for (const span of spans) {
    for (let i = lineAt(lines, span.start); i < lines.length && (lines[i] as Line).start < Math.max(span.end, span.start + 1); i++) {
      if (intersects(lines[i] as Line, span)) hit.add(i);
    }
  }
  return hit;
}

/** Replace every line touched by a span once, preserving clean lines, indentation, line count and terminators. */
export function renderRedacted(text: string, spans: Span[], format: TextFormat): { text: string; count: number } {
  const lines = linesOf(text);
  const hit = hitLines(lines, spans);
  if (!hit.size) return { text, count: 0 };
  const parts: string[] = [];
  for (const [i, line] of lines.entries()) {
    parts.push(hit.has(i) ? line.indent + marker(format) + text.slice(line.contentEnd, line.end) : text.slice(line.start, line.end));
  }
  return { text: parts.join(""), count: hit.size };
}
