// Confluence storage XHTML → markdown-ish text. Deterministic, regex-based, no DOM/npm dep (spec §2.5).
// M0-observed tag set: p, br, strong, h1-h6, ul/li, table family, ac:structured-macro (code/status/
// others), ac:image/ri:attachment, ac:link, a. Everything else degrades to concatenated text.

const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " ",
  "&ndash;": "–", "&mdash;": "—", "&hellip;": "…",
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|ndash|mdash|hellip);/g, (m) => ENTITIES[m] ?? m);
}

/** Title of a macro/link: its `ac:parameter ac:name="title"`, else the `ri:* content-title` attribute. */
function titleOf(m: string): string | undefined {
  return param(m, "title") ?? m.match(/\bcontent-title="([^"]*)"/)?.[1];
}

function param(inner: string, name: string): string | undefined {
  const m = inner.match(new RegExp(`<ac:parameter[^>]*ac:name="${name}"[^>]*>([\\s\\S]*?)</ac:parameter>`));
  return m ? decodeEntities(stripTags(m[1])).trim() : undefined;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

/** Phase 1: replace self-contained macros/images before the tag walk (their inner text must not leak).
 *  Code fences are stashed as \u0000N\u0000 placeholders — their CDATA must survive the tag walk verbatim. */
function replaceMacros(s: string): { s: string; fenced: string[] } {
  const fenced: string[] = [];
  s = s.replace(/<ac:structured-macro[^>]*ac:name="code"[\s\S]*?<\/ac:structured-macro>/g, (macro) => {
    const m = macro.match(/<ac:plain-text-body>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/ac:plain-text-body>/);
    if (!m) return "";
    fenced.push(`\n\`\`\`\n${m[1].trim()}\n\`\`\`\n`);
    return `\u0000${fenced.length - 1}\u0000`;
  });
  s = s.replace(/<ac:structured-macro[^>]*ac:name="status"[\s\S]*?<\/ac:structured-macro>/g, (macro) => {
    const t = titleOf(macro);
    return t ? `[${t}]` : "";
  });
  s = s.replace(/<ac:structured-macro[\s\S]*?<\/ac:structured-macro>/g, (macro) => titleOf(macro) ?? "");
  s = s.replace(/<ac:image[\s\S]*?<\/ac:image>/g, (m) => {
    const f = m.match(/ri:filename="([^"]*)"/);
    return f ? `[image: ${f[1]}]` : "";
  });
  s = s.replace(/<ac:link[\s\S]*?<\/ac:link>/g, (m) => titleOf(m) ?? stripTags(m));
  return { s, fenced };
}

function headingFor(tag: string): string | undefined {
  const m = tag.match(/^<h([1-6])\b/);
  return m ? `\n${"#".repeat(Number(m[1]))} ` : undefined;
}

interface WalkState {
  out: string;
  inCell: boolean;
  cellText: string;
  rowCells: number;
  linkHref: string | null;
}

function endCell(st: WalkState): void {
  if (!st.inCell) return;
  st.inCell = false;
  if (st.rowCells > 0) st.out += " | ";
  st.rowCells++;
  st.out += decodeEntities(st.cellText).replace(/\s+/g, " ").trim();
  st.cellText = "";
}

function endRow(st: WalkState): void {
  if (st.rowCells > 0) { st.out += "\n"; st.rowCells = 0; }
  if (st.inCell) endCell(st);
}

/** Table tags (cell/row/table), true when consumed. */
function tableTag(t: string, st: WalkState): boolean {
  if (t.startsWith("</th>") || t.startsWith("</td>")) { endCell(st); return true; }
  if (t.startsWith("<th") || t.startsWith("<td")) { st.inCell = true; st.cellText = ""; return true; }
  if (t.startsWith("<tr") || t.startsWith("</tr>") || t.startsWith("</table>")) { endRow(st); return true; }
  if (t.startsWith("<table")) { st.out += "\n"; return true; }
  return false;
}

/** Inline link tags (href is remembered to annotate the link text on close). */
function linkTag(t: string, st: WalkState): boolean {
  if (t.startsWith("<a")) { st.linkHref = t.match(/href="([^"]*)"/)?.[1] ?? null; return true; }
  if (t === "</a>") {
    if (st.linkHref) st.out = `${st.out.replace(/\s*$/, "")} (${st.linkHref})`;
    st.linkHref = null;
    return true;
  }
  return false;
}

/** Block tags: headings, list items, breaks, paragraph/div ends, strong. */
function blockTag(t: string, st: WalkState): boolean {
  const h = headingFor(t);
  if (h) { st.out += h; return true; }
  if (t.startsWith("</h")) { st.out += "\n"; return true; }
  if (t.startsWith("<li")) { st.out += "\n- "; return true; }
  if (/^<br\s*\/?>$/.test(t)) { st.out += "\n"; return true; }
  if (t.startsWith("</p>") || t.startsWith("</div>")) { st.out += "\n"; return true; }
  if (t.startsWith("<strong")) { st.out += "**"; return true; }
  if (t === "</strong>") { st.out += "**"; return true; }
  return false;
}

/** Handle one tag, returning true when it was consumed. */
function handleTag(t: string, st: WalkState): boolean {
  return tableTag(t, st) || linkTag(t, st) || blockTag(t, st);
}

/** Phase 2: single tag-walk over the macro-free string; block ends add newlines, table cells pipe-join. */
export function storageToText(xhtml: string): string {
  const { s, fenced } = replaceMacros(xhtml);
  const st: WalkState = { out: "", inCell: false, cellText: "", rowCells: 0, linkHref: null };
  for (const part of s.split(/(<[^>]+>)/g)) {
    if (!part) continue;
    if (!part.startsWith("<")) {
      if (st.inCell) st.cellText += part;
      else st.out += part;
      continue;
    }
    if (!handleTag(part.trim(), st)) continue; // other tags (colgroup, em, ...): drop the tag, keep the text
  }
  endRow(st);
  const out = st.out.replace(/\u0000(\d+)\u0000/g, (_, i) => fenced[Number(i)]);
  return decodeEntities(out).replace(/\n{3,}/g, "\n\n").trim().replace(/\n(\s*\| )/g, "\n");
}
