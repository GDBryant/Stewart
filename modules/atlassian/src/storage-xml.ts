// Markdown-ish subset -> Confluence storage XHTML (the write direction of storage.ts).
// Supported: h1-h6, bold/italic/inline code, [text](https://...), bullet/ordered lists,
// fenced code blocks, GFM pipe tables, paragraphs; blank line = new paragraph.
// Unknown syntax degrades to escaped plain text — content is never dropped (only reflowed).

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Escape plain text for storage-XML text nodes. */
export function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
}

export const INLINE_RE = /\*\*([^*]+?)\*\*|\*([^*]+?)\*|`([^`]+?)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
export const FENCE_RE = /^\s*```/;
export const HEADING_RE = /^(#{1,6})\s+(.*)$/;
export const BULLET_RE = /^[-*+]\s+(.*)$/;
export const ORDERED_RE = /^\d+[.)]\s+(.*)$/;
export const CELL_RE = /^\s*\|(.+)\|\s*$/;

export interface Inline { text: string; bold: boolean; em: boolean; code: boolean; url: string | null }

/** Split a line into styled inline segments (unmatched text = plain, always kept). */
export function inlineSegments(line: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE_RE)) {
    if (m.index! > last) out.push({ text: line.slice(last, m.index), bold: false, em: false, code: false, url: null });
    const [full, bold, em, code, linkText, url] = m;
    const seg: Inline = { text: bold ?? em ?? code ?? linkText ?? full, bold: !!bold, em: !!em, code: !!code, url: url ?? null };
    out.push(seg);
    last = m.index! + full.length;
  }
  if (last < line.length) out.push({ text: line.slice(last), bold: false, em: false, code: false, url: null });
  return out;
}

/** Render inline segments as escaped XML with strong/em/code/a tags. */
function renderInline(line: string): string {
  return inlineSegments(line)
    .map((seg) => {
      let x = xmlEscape(seg.text);
      if (seg.code) x = `<code>${x}</code>`;
      if (seg.em) x = `<em>${x}</em>`;
      if (seg.bold) x = `<strong>${x}</strong>`;
      if (seg.url) x = `<a href="${xmlEscape(seg.url)}">${x}</a>`;
      return x;
    })
    .join("");
}

/** Body = lines between the opening fence (index i) and the next fence line (or end of document). */
function renderFenced(lines: string[], i: number): { xml: string; next: number } {
  let end = lines.length;
  for (let k = i + 1; k < lines.length; k++) {
    if (FENCE_RE.test(lines[k]!)) { end = k; break; }
  }
  const body = lines.slice(i + 1, end).join("\n");
  return { xml: `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`, next: end < lines.length ? end + 1 : end };
}

function renderRowCells(line: string): string[] {
  const m = CELL_RE.exec(line);
  if (!m) return [];
  return m[1]!.split("|").map((c) => c.trim());
}

/** GFM pipe table -> storage table XML (first row = header). */
function renderTable(lines: string[], i: number): { xml: string; next: number } {
  const rows: string[][] = [];
  let j = i;
  while (j < lines.length && CELL_RE.test(lines[j]!)) {
    const cells = renderRowCells(lines[j]!);
    const isSeparator = cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
    if (!isSeparator) rows.push(cells);
    j++;
  }
  const [head, ...body] = rows;
  const tr = (cells: string[], tag: string) => `<tr>${cells.map((c) => `<${tag}>${renderInline(c)}</${tag}>`).join("")}</tr>`;
  const thead = head ? `<thead>${tr(head, "th")}</thead>` : "";
  const tbody = body.map((r) => tr(r, "td")).join("");
  return { xml: `<table>${thead}<tbody>${tbody}</tbody></table>`, next: j };
}

/** Split a paragraph's lines on `<br>` tokens (literal, not rendered). */
function paragraphXml(line: string): string {
  const parts = line.split(/<br\s*\/?>/i).map((p) => renderInline(p.trim()));
  return `<p>${parts.join("<br />")}</p>`;
}

/** A line that starts a list, a table, a fence, a heading or an empty line is not plain paragraph text. */
function isBlockStart(line: string): boolean {
  return line.trim() === "" || FENCE_RE.test(line) || HEADING_RE.test(line) || BULLET_RE.test(line) || ORDERED_RE.test(line) || CELL_RE.test(line);
}

/** List block: consumes all consecutive same-kind list lines; returns xml + next index. */
function renderList(lines: string[], i: number): { xml: string; next: number } {
  const ordered = ORDERED_RE.test(lines[i]!);
  const re = ordered ? ORDERED_RE : BULLET_RE;
  const items: string[] = [];
  let j = i;
  while (j < lines.length && re.test(lines[j]!)) {
    items.push(`<li>${renderInline(re.exec(lines[j]!)![1]!)}</li>`);
    j++;
  }
  return { xml: `<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`, next: j };
}

/** Paragraph block: joins consecutive plain lines with breaks; returns xml + next index. */
function renderParagraph(lines: string[], i: number): { xml: string; next: number } {
  let para = lines[i]!;
  let j = i + 1;
  while (j < lines.length && !isBlockStart(lines[j]!)) { para += `<br />${lines[j]!}`; j++; }
  return { xml: paragraphXml(para), next: j };
}

/** Try to render the block starting at line i; undefined when the line is blank (skip it). */
function renderBlock(lines: string[], i: number): { xml: string; next: number } | undefined {
  const line = lines[i]!;
  if (line.trim() === "") return undefined;
  if (FENCE_RE.test(line)) return renderFenced(lines, i);
  const h = HEADING_RE.exec(line);
  if (h) return { xml: `<h${h[1]!.length}>${renderInline(h[2]!.trim())}</h${h[1]!.length}>`, next: i + 1 };
  if (BULLET_RE.test(line) || ORDERED_RE.test(line)) return renderList(lines, i);
  if (CELL_RE.test(line) && i + 1 < lines.length && CELL_RE.test(lines[i + 1]!)) return renderTable(lines, i);
  return renderParagraph(lines, i);
}

/** Convert the markdown subset to storage XHTML. Empty/whitespace input is "". */
export function markdownToStorageXml(markdown: string): string {
  const blocks: string[] = [];
  let i = 0;
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  while (i < lines.length) {
    const r = renderBlock(lines, i);
    i = r?.next ?? i + 1;
    if (r) blocks.push(r.xml);
  }
  return blocks.join("\n");
}

