// Markdown subset -> ADF (Atlassian Document Format). The write direction of adf.ts,
// mirroring the block/inline subset already proven in storage-xml.ts:
// h1-h6, bold/italic/inline code, [text](https://...), bullet/ordered lists,
// fenced code blocks, GFM pipe tables, paragraphs; blank line = new paragraph.
// Unknown syntax degrades to plain text nodes — content is never dropped (only reflowed).
import { inlineSegments, FENCE_RE, HEADING_RE, BULLET_RE, ORDERED_RE, CELL_RE, type Inline } from "./storage-xml.js";

type Node = Record<string, unknown>;

function text(text: string, marks?: Node[]): Node {
  return { type: "text", text, ...(marks?.length ? { marks } : {}) };
}

function marksOf(seg: Inline): Node[] {
  const out: Node[] = [];
  if (seg.bold) out.push({ type: "strong" });
  if (seg.em) out.push({ type: "em" });
  if (seg.code) out.push({ type: "code" });
  if (seg.url) out.push({ type: "link", attrs: { href: seg.url } });
  return out;
}

/** Inline segments -> ADF text nodes (unmatched text kept as a plain node). */
function inlineNodes(line: string): Node[] {
  return inlineSegments(line).map((s) => text(s.text, marksOf(s)));
}

/** Body between the opening fence (index i) and the next fence (or end of document). */
function fenceBody(lines: string[], i: number): { text: string; next: number } {
  let end = lines.length;
  for (let k = i + 1; k < lines.length; k++) {
    if (FENCE_RE.test(lines[k]!)) { end = k; break; }
  }
  const body = lines.slice(i + 1, end).join("\n");
  return { text: body, next: end < lines.length ? end + 1 : end };
}

function rowCells(line: string): string[] {
  const m = CELL_RE.exec(line);
  if (!m) return [];
  return m[1]!.split("|").map((c) => c.trim());
}

function isSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/** GFM pipe table -> ADF table (first non-separator row = header). */
function tableNode(lines: string[], i: number): { node: Node; next: number } {
  const rows: string[][] = [];
  let j = i;
  while (j < lines.length && CELL_RE.test(lines[j]!)) {
    const cells = rowCells(lines[j]!);
    if (!isSeparator(cells)) rows.push(cells);
    j++;
  }
  const [head, ...body] = rows;
  const cell = (c: string, tag: string): Node => ({
    type: tag,
    content: [{ type: "paragraph", content: inlineNodes(c) }],
  });
  const row = (cells: string[], tag: string): Node => ({
    type: "tableRow",
    content: cells.map((c) => cell(c, tag)),
  });
  const trs: Node[] = [];
  if (head) trs.push(row(head, "tableHeader"));
  for (const r of body) trs.push(row(r, "tableCell"));
  return { node: { type: "table", content: trs }, next: j };
}

/** List block: consumes consecutive same-kind list lines. */
function listNode(lines: string[], i: number): { node: Node; next: number } {
  const ordered = ORDERED_RE.test(lines[i]!);
  const re = ordered ? ORDERED_RE : BULLET_RE;
  const items: Node[] = [];
  let j = i;
  while (j < lines.length && re.test(lines[j]!)) {
    items.push({ type: "listItem", content: [{ type: "paragraph", content: inlineNodes(re.exec(lines[j]!)![1]!) }] });
    j++;
  }
  return { node: { type: ordered ? "orderedList" : "bulletList", content: items }, next: j };
}

/** Paragraph block: consecutive plain lines joined with hardBreak nodes. */
function paragraphNode(lines: string[], i: number): { node: Node; next: number } {
  const content: Node[] = [];
  let j = i;
  for (;;) {
    const line = lines[j]!;
    if (j === i) content.push(...inlineNodes(line));
    else { content.push({ type: "hardBreak" }, ...inlineNodes(line)); }
    j++;
    if (j >= lines.length || isBlockStart(lines[j]!)) break;
  }
  return { node: { type: "paragraph", content }, next: j };
}

/** A line starting a list, table, fence, heading or a blank line is not plain paragraph text. */
function isBlockStart(line: string): boolean {
  return line.trim() === "" || FENCE_RE.test(line) || HEADING_RE.test(line) || BULLET_RE.test(line) || ORDERED_RE.test(line) || CELL_RE.test(line);
}

/** Try to render the block at line i; undefined when the line is blank (skipped). */
function block(lines: string[], i: number): { node: Node; next: number } | undefined {
  const line = lines[i]!;
  if (line.trim() === "") return undefined;
  if (FENCE_RE.test(line)) {
    const b = fenceBody(lines, i);
    return { node: { type: "codeBlock", content: [text(b.text)] }, next: b.next };
  }
  const h = HEADING_RE.exec(line);
  if (h) return { node: { type: "heading", attrs: { level: h[1]!.length }, content: inlineNodes(h[2]!.trim()) }, next: i + 1 };
  if (BULLET_RE.test(line) || ORDERED_RE.test(line)) return listNode(lines, i);
  if (CELL_RE.test(line) && i + 1 < lines.length && CELL_RE.test(lines[i + 1]!)) return tableNode(lines, i);
  return paragraphNode(lines, i);
}

/** Convert the markdown subset to an ADF doc. Empty/whitespace input is an empty-doc (one empty paragraph)
 *  so the JSON is always a valid `doc` node. */
export function markdownToAdf(markdown: string): Node {
  const blocks: Node[] = [];
  let i = 0;
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  while (i < lines.length) {
    const r = block(lines, i);
    i = r?.next ?? i + 1;
    if (r) blocks.push(r.node);
  }
  return { type: "doc", version: 1, content: blocks.length ? blocks : [{ type: "paragraph", content: [] }] };
}
