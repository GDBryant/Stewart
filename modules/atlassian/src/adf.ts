// ADF (Atlassian Document Format) <-> text converters. M0-observed node set only; unknown nodes degrade to text.
type Node = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: Node[] };

function attrText(n: Node, key: string): string {
  const v = n.attrs?.[key];
  return typeof v === "string" ? v : "";
}

function textWithMarks(n: Node): string {
  const text = n.text ?? "";
  const marks = n.marks ?? [];
  let out = text;
  for (const m of marks) {
    if (m.type === "code") out = `\`${out}\``;
    else if (m.type === "strong") out = `**${out}**`;
    else if (m.type === "em") out = `*${out}*`;
    else if (m.type === "link") {
      const href = m.attrs?.href;
      if (typeof href === "string" && href) out = `[${out}](${href})`;
    }
  }
  return out;
}

function renderList(node: Node, ordered: boolean, depth: number): string {
  const items = node.content ?? [];
  const pad = "  ".repeat(depth);
  return items.map((item, i) => {
    const marker = ordered ? `${i + 1}. ` : "- ";
    const inner = (item.content ?? []).map((c) => nodeToText(c, depth + 1)).join("");
    const lines = inner.split("\n");
    const first = lines[0] ?? "";
    const rest = lines.slice(1).filter((l) => l !== "").map((l) => `${pad}  ${l}`);
    return [`${pad}${marker}${first}`, ...rest].filter((l) => l !== "").join("\n");
  }).join("\n");
}

function renderTable(node: Node): string {
  const rows = node.content ?? [];
  return rows.map((row) => {
    const cells = (row.content ?? []).map((cell) => {
      const inner = (cell.content ?? []).map((c) => nodeToText(c, 0)).join(" ");
      return inner.replaceAll("\n", " ").trim();
    });
    return `| ${cells.join(" | ")} |`;
  }).join("\n");
}

const JOIN: Record<string, string> = { doc: "\n", paragraph: "", listItem: "", mediaSingle: "", tableRow: " ", tableHeader: " ", tableCell: " ", docFallback: " " };

function renderSpecial(node: Node, depth: number): string | undefined {
  switch (node.type) {
    case "text": return textWithMarks(node);
    case "heading": {
      const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      const inner = (node.content ?? []).map((c) => nodeToText(c, depth)).join("");
      return `${"#".repeat(Math.min(Math.max(level, 1), 6))} ${inner}`;
    }
    case "codeBlock": {
      const inner = (node.content ?? []).map((c) => c.text ?? "").join("");
      return `\`\`\`\n${inner}\n\`\`\``;
    }
    case "hardBreak": return "\n";
    case "inlineCard": return attrText(node, "url");
    case "media": return `[attachment: ${attrText(node, "alt")}]`;
  }
  return undefined;
}

function renderComposite(node: Node, depth: number): string | undefined {
  switch (node.type) {
    case "mention": return attrText(node, "text");
    case "bulletList": return renderList(node, false, depth);
    case "orderedList": return renderList(node, true, depth);
    case "blockquote": {
      const inner = (node.content ?? []).map((c) => nodeToText(c, depth)).join("");
      return inner.split("\n").map((l) => `> ${l}`).join("\n");
    }
    case "table": return renderTable(node);
  }
  return undefined;
}

function nodeToText(node: Node, depth = 0): string {
  if (!node || typeof node !== "object") return "";
  const special = renderSpecial(node, depth) ?? renderComposite(node, depth);
  if (special !== undefined) return special;
  const sep = JOIN[node.type ?? ""] ?? "";
  return (node.content ?? []).map((c) => nodeToText(c, depth)).join(sep);
}

/** Recursive ADF -> markdown-ish text. Non-object input returns "". */
export function adfToText(doc: unknown): string {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return "";
  return nodeToText(doc as Node).trim();
}

/** Blank-line separated paragraphs; single newlines become hardBreak nodes (M0-verified round-trip shape). */
export function textToAdf(text: string): Record<string, unknown> {
  const paragraphs = text.split(/\r?\n\r?\n+/).map((p) => {
    const lines = p.split(/\r?\n/);
    const content: Record<string, unknown>[] = [];
    lines.forEach((line, i) => {
      if (i > 0) content.push({ type: "hardBreak" });
      if (line !== "") content.push({ type: "text", text: line });
    });
    return { type: "paragraph", content };
  });
  return { type: "doc", version: 1, content: paragraphs };
}
