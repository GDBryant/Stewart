// Markdown subset -> Confluence storage XHTML (write direction).
import { describe, expect, it } from "vitest";
import { markdownToStorageXml, xmlEscape } from "../src/storage-xml.js";

describe("xmlEscape", () => {
  it("escapes the five XML characters", () => {
    expect(xmlEscape(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&apos;");
  });
});

describe("markdownToStorageXml paragraphs", () => {
  it("renders a plain line as a paragraph", () => {
    expect(markdownToStorageXml("Hello world")).toBe("<p>Hello world</p>");
  });

  it("separates paragraphs on blank lines", () => {
    expect(markdownToStorageXml("one\n\ntwo")).toBe("<p>one</p>\n<p>two</p>");
  });

  it("merges consecutive lines with a break", () => {
    expect(markdownToStorageXml("a\nb")).toBe("<p>a<br />b</p>");
  });

  it("respects a literal <br /> token", () => {
    expect(markdownToStorageXml("a<br />b")).toBe("<p>a<br />b</p>");
  });

  it("empty and whitespace input is empty", () => {
    expect(markdownToStorageXml("")).toBe("");
    expect(markdownToStorageXml("  \n\n ")).toBe("");
  });

  it("escapes raw html in text", () => {
    expect(markdownToStorageXml("a <b> & \"q\"")).toBe("<p>a &lt;b&gt; &amp; &quot;q&quot;</p>");
  });
});

describe("markdownToStorageXml inlines", () => {
  it("renders bold, italic, code and links", () => {
    expect(markdownToStorageXml("**bold** and *em* and `code`")).toBe(
      "<p><strong>bold</strong> and <em>em</em> and <code>code</code></p>",
    );
  });

  it("renders a link with href and keeps the text", () => {
    expect(markdownToStorageXml("[docs](https://altron.atlassian.net/x)")).toBe(
      '<p><a href="https://altron.atlassian.net/x">docs</a></p>',
    );
  });

  it("escapes markup inside link text", () => {
    expect(markdownToStorageXml("[a < b](https://x.test)")).toBe('<p><a href="https://x.test">a &lt; b</a></p>');
  });

  it("degrades unknown inline syntax to plain text", () => {
    expect(markdownToStorageXml("**unmatched and ~tilde~")).toBe("<p>**unmatched and ~tilde~</p>");
  });
});

describe("markdownToStorageXml blocks", () => {
  it("renders headings h1-h6", () => {
    expect(markdownToStorageXml("# H1\n### H3\n###### H6")).toBe("<h1>H1</h1>\n<h3>H3</h3>\n<h6>H6</h6>");
  });

  it("renders bullet lists", () => {
    expect(markdownToStorageXml("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(markdownToStorageXml("* x\n+ y")).toBe("<ul><li>x</li><li>y</li></ul>");
  });

  it("renders ordered lists", () => {
    expect(markdownToStorageXml("1. a\n2) b")).toBe("<ol><li>a</li><li>b</li></ol>");
  });

  it("renders lists with inline styling", () => {
    expect(markdownToStorageXml("- **one** and two")).toBe("<ul><li><strong>one</strong> and two</li></ul>");
  });

  it("renders a fenced code block and keeps content verbatim (no escaping)", () => {
    const out = markdownToStorageXml("before\n```js\nconst a = 1 < 2; // &\n```\nafter");
    expect(out).toContain("<ac:structured-macro ac:name=\"code\">");
    expect(out).toContain("<![CDATA[const a = 1 < 2; // &]]>");
    expect(out).toContain("<p>before</p>");
    expect(out).toContain("<p>after</p>");
  });

  it("keeps an unterminated fence to the end of the document", () => {
    const out = markdownToStorageXml("```\nline one\nline two");
    expect(out).toBe("<ac:structured-macro ac:name=\"code\"><ac:plain-text-body><![CDATA[line one\nline two]]></ac:plain-text-body></ac:structured-macro>");
  });

  it("renders a GFM table with header and body rows", () => {
    const out = markdownToStorageXml("| A | B |\n|---|---|\n| 1 | 2 |\n| x | **y** |");
    expect(out).toBe(
      "<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr><tr><td>x</td><td><strong>y</strong></td></tr></tbody></table>",
    );
  });

  it("skips the separator row and keeps the first row as the header", () => {
    const out = markdownToStorageXml("| 1 | 2 |\n|---|---|");
    expect(out).toBe("<table><thead><tr><th>1</th><th>2</th></tr></thead><tbody></tbody></table>");
  });

  it("does not treat a single pipe cell as a table", () => {
    expect(markdownToStorageXml("| just one cell |")).toBe("<p>| just one cell |</p>");
  });
});
