// ADF <-> text converters, pinned against the M0-observed node set.
import { describe, expect, it } from "vitest";
import { adfToText, textToAdf } from "../src/api.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("adfToText", () => {
  it("converts plain paragraphs and text marks", () => {
    const doc = { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
      { type: "paragraph", content: [
        { type: "text", text: "bold", marks: [{ type: "strong" }] },
        { type: "text", text: " and " },
        { type: "text", text: "code", marks: [{ type: "code" }] },
        { type: "text", text: " and " },
        { type: "text", text: "link", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
      ] },
    ] };
    expect(adfToText(doc)).toBe("Hello\n**bold** and `code` and [link](https://example.com)");
  });

  it("renders a link mark with a non-string href as plain text", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [
      { type: "text", text: "x", marks: [{ type: "link", attrs: { href: 5 } }] },
    ] }] };
    expect(adfToText(doc)).toBe("x");
  });

  it("converts headings with level", () => {
    const doc = { type: "doc", content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Title" }] }] };
    expect(adfToText(doc)).toBe("### Title");
  });

  it("converts bullet and ordered lists", () => {
    const doc = { type: "doc", content: [
      { type: "bulletList", content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] },
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "b" }] }] },
      ] },
      { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] },
    ] };
    expect(adfToText(doc)).toBe("- a\n- b\n1. one");
  });

  it("converts code blocks, blockquotes and hard breaks", () => {
    const doc = { type: "doc", content: [
      { type: "codeBlock", content: [{ type: "text", text: "fn main() {}" }] },
      { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "quoted" }] }] },
      { type: "paragraph", content: [{ type: "text", text: "line1" }, { type: "hardBreak" }, { type: "text", text: "line2" }] },
    ] };
    expect(adfToText(doc)).toBe("```\nfn main() {}\n```\n> quoted\nline1\nline2");
  });

  it("converts mention (keeps leading @), inlineCard and media", () => {
    const doc = { type: "doc", content: [
      { type: "paragraph", content: [{ type: "mention", attrs: { text: "@alice" } }] },
      { type: "paragraph", content: [{ type: "inlineCard", attrs: { url: "https://example.atlassian.net/wiki/x/abc" } }] },
      { type: "mediaSingle", content: [{ type: "media", attrs: { type: "file", alt: "report.pdf" } }] },
    ] };
    expect(adfToText(doc)).toBe("@alice\nhttps://example.atlassian.net/wiki/x/abc\n[attachment: report.pdf]");
  });

  it("converts em marks and missing attrs degrade gracefully", () => {
    const doc = { type: "doc", content: [
      { type: "paragraph", content: [
        { type: "text", text: "em", marks: [{ type: "em" }] },
        { type: "text", text: " link-nomark", marks: [{ type: "link" }] },
        { type: "mention" },
        { type: "inlineCard" },
      ] },
      { type: "docFallback", content: [{ type: "paragraph", content: [{ type: "text", text: "ff" }] }] },
    ] };
    expect(adfToText(doc)).toBe("*em* link-nomark\nff");
  });

  it("converts tables to pipe rows", () => {
    const doc = { type: "doc", content: [{ type: "table", content: [
      { type: "tableRow", content: [
        { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "h1" }] }] },
        { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "h2" }] }] },
      ] },
      { type: "tableRow", content: [
        { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] },
        { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "b" }] }] },
      ] },
    ] }] };
    expect(adfToText(doc)).toBe("| h1 | h2 |\n| a | b |");
  });

  it("degrades unknown nodes to their text content; non-objects become empty", () => {
    expect(adfToText({ type: "customWidget", content: [{ type: "paragraph", content: [{ type: "text", text: "inner" }] }] })).toBe("inner");
    expect(adfToText(null)).toBe("");
    expect(adfToText(undefined)).toBe("");
    expect(adfToText("nope")).toBe("");
    expect(adfToText([])).toBe("");
  });

  it("ignores attrs.localId noise", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", attrs: { localId: "xyz" }, content: [{ type: "text", text: "clean" }] }] };
    expect(adfToText(doc)).toBe("clean");
  });
});

describe("textToAdf", () => {
  it("splits on blank lines into paragraphs and newlines into hardBreaks", () => {
    const doc = textToAdf("one\ntwo\n\nthree") as { type: string; content: { type: string; content?: unknown[] }[] };
    expect(doc.type).toBe("doc");
    expect(doc.content).toHaveLength(2);
    const p1 = doc.content[0]!;
    expect(p1.type).toBe("paragraph");
    expect(p1.content).toEqual([{ type: "text", text: "one" }, { type: "hardBreak" }, { type: "text", text: "two" }]);
    expect(doc.content[1]!.content).toEqual([{ type: "text", text: "three" }]);
  });

  it("empty input produces one empty paragraph", () => {
    expect(textToAdf("")).toEqual({ type: "doc", version: 1, content: [{ type: "paragraph", content: [] }] });
  });

  it("round-trips: the fixture comment converts to text, and textToAdf(adfToText(t)) is stable", () => {
    const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures/jira-comment-post-response.json"), "utf8"));
    const text = adfToText(fixture.body);
    expect(text).toBe("API integration test comment (Stewart M0 spike) — will be deleted immediately.\nsecond line after blank\nafter hardBreak");
    expect(adfToText(textToAdf(text))).toBe(text);
    const reencoded = textToAdf(text) as { content: Record<string, unknown>[] };
    // doc joins paragraphs with a single newline, so re-encoding yields one paragraph with hardBreaks
    expect(reencoded.content).toHaveLength(1);
    expect(reencoded.content[0]).toEqual({ type: "paragraph", content: [{ type: "text", text: "API integration test comment (Stewart M0 spike) — will be deleted immediately." }, { type: "hardBreak" }, { type: "text", text: "second line after blank" }, { type: "hardBreak" }, { type: "text", text: "after hardBreak" }] });
  });
});
