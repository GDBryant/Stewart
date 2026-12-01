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

/** Replace every line touched by a span once, preserving clean lines, indentation, line count and terminators. */
export function renderRedacted(text: string, spans: Span[], format: TextFormat): { text: string; count: number } {
  const lines = linesOf(text);
  const hit = new Set<number>();
  for (const span of spans) lines.forEach((line, i) => {
    if (intersects(line, span)) hit.add(i);
  });
  if (!hit.size) return { text, count: 0 };
  let out = "";
  for (const [i, line] of lines.entries()) {
    if (!hit.has(i)) out += text.slice(line.start, line.end);
    else out += line.indent + marker(format) + text.slice(line.contentEnd, line.end);
  }
  return { text: out, count: hit.size };
}
