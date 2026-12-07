// Markdown subset -> ADF (write direction), pinned against the same subset as storage-xml.
import { describe, expect, it } from "vitest";
import { markdownToAdf } from "../src/api.js";
import { adfToText } from "../src/api.js";

describe("markdownToAdf paragraphs", () => {
  it("renders a plain line as a paragraph", () => {
    expect(markdownToAdf("Hello world")).toEqual({
      type: "doc", version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hello world" }] }],
    });
  });

  it("separates paragraphs on blank lines", () => {
    const doc = markdownToAdf("one\n\ntwo");
    expect(doc.content).toHaveLength(2);
  });

  it("merges consecutive lines with a hardBreak", () => {
    expect(markdownToAdf("a\nb")).toEqual({
      type: "doc", version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: "a" }, { type: "hardBreak" }, { type: "text", text: "b" }] }],
    });
  });

  it("empty and whitespace input is an empty doc (one empty paragraph)", () => {
    expect(markdownToAdf("")).toEqual({ type: "doc", version: 1, content: [{ type: "paragraph", content: [] }] });
    expect(markdownToAdf("  \n\n ")).toEqual({ type: "doc", version: 1, content: [{ type: "paragraph", content: [] }] });
  });
});

describe("markdownToAdf inlines", () => {
  it("renders bold, em, code and link marks", () => {
    const doc = markdownToAdf("**bold** and *em* and `code` and [l](https://x.test)");
    const p = doc.content[0]!;
    expect(p.content).toEqual([
      { type: "text", text: "bold", marks: [{ type: "strong" }] },
      { type: "text", text: " and " },
      { type: "text", text: "em", marks: [{ type: "em" }] },
      { type: "text", text: " and " },
      { type: "text", text: "code", marks: [{ type: "code" }] },
      { type: "text", text: " and " },
      { type: "text", text: "l", marks: [{ type: "link", attrs: { href: "https://x.test" } }] },
    ]);
  });

  it("degrades unknown inline syntax to plain text", () => {
    expect(markdownToAdf("**unmatched and ~tilde~")).toEqual({
      type: "doc", version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: "**unmatched and ~tilde~" }] }],
    });
  });
});

describe("markdownToAdf blocks", () => {
  it("renders headings with level", () => {
    const doc = markdownToAdf("# H1\n### H3");
    expect(doc.content).toEqual([
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "H1" }] },
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "H3" }] },
    ]);
  });

  it("renders bullet and ordered lists", () => {
    const doc = markdownToAdf("- a\n- **b**\n\n1. one");
    expect(doc.content).toEqual([
      { type: "bulletList", content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] },
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "b", marks: [{ type: "strong" }] }] }] },
      ] },
      { type: "orderedList", content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] },
      ] },
    ]);
  });

  it("renders a fenced code block verbatim", () => {
    const doc = markdownToAdf("```\nconst a = 1 < 2; // &\n```");
    expect(doc.content).toEqual([{ type: "codeBlock", content: [{ type: "text", text: "const a = 1 < 2; // &" }] }]);
  });

  it("keeps an unterminated fence to the end of the document", () => {
    const doc = markdownToAdf("```\nline one\nline two");
    expect(doc.content).toEqual([{ type: "codeBlock", content: [{ type: "text", text: "line one\nline two" }] }]);
  });

  it("renders a GFM table (first row = header, separator skipped)", () => {
    const doc = markdownToAdf("| A | B |\n|---|---|\n| 1 | **2** |");
    expect(doc.content).toEqual([
      { type: "table", content: [
        { type: "tableRow", content: [
          { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }] },
          { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] },
        ] },
        { type: "tableRow", content: [
          { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "1" }] }] },
          { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "2", marks: [{ type: "strong" }] }] }] },
        ] },
      ] },
    ]);
  });

  it("does not treat a single pipe cell as a table", () => {
    const doc = markdownToAdf("| just one cell |");
    expect(doc.content).toEqual([{ type: "paragraph", content: [{ type: "text", text: "| just one cell |" }] }]);
  });
});

describe("round-trip via adfToText", () => {
  it("round-trips heading + inlines + lists + codeblock exactly (no separator/blank-line reflow)", () => {
    const md = "# Title\n**bold** and [l](https://x.test)\n- a\n- b\n1. one\n```\nconst x = 1\n```";
    expect(adfToText(markdownToAdf(md))).toBe(md);
  });

  it("matches textToAdf output for plain text (M0-verified shape)", () => {
    const doc = markdownToAdf("one\ntwo\n\nthree");
    const p1 = doc.content[0]!;
    expect(p1.content).toEqual([{ type: "text", text: "one" }, { type: "hardBreak" }, { type: "text", text: "two" }]);
    expect(doc.content).toHaveLength(2);
  });
});
