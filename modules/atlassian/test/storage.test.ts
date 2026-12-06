// M5: storage XHTML → text (spec §2.5). Deterministic, no DOM.
import { describe, expect, it } from "vitest";
import { storageToText } from "../src/storage.js";

describe("storageToText", () => {
  it("renders paragraphs, breaks, and strong", () => {
    const out = storageToText(`<p local-id="a"><strong>Reporting Period:</strong> Week Ending 23 October 2026<br /><strong>Prepared for:</strong> Retailer Stakeholders</p>`);
    expect(out).toContain("**Reporting Period:** Week Ending 23 October 2026");
    expect(out).toContain("**Prepared for:** Retailer Stakeholders");
  });

  it("renders headings as markdown", () => {
    expect(storageToText("<h2 local-id=\"x\">1. Executive Summary</h2>")).toBe("## 1. Executive Summary");
    expect(storageToText("<h3>3.3 Reporting</h3>")).toBe("### 3.3 Reporting");
  });

  it("renders lists", () => {
    const out = storageToText("<ul><li>first</li><li>second</li></ul>");
    expect(out).toContain("- first");
    expect(out).toContain("- second");
  });

  it("renders tables as pipe rows", () => {
    const out = storageToText("<table><tr><th>Col A</th><td>1</td></tr><tr><td>a</td><td>b</td></tr></table>");
    const lines = out.split("\n");
    expect(lines.some((l) => l.includes("Col A") && l.includes("1"))).toBe(true);
    expect(lines.some((l) => l.includes("a | b"))).toBe(true);
  });

  it("renders the code macro as a fenced block and keeps CDATA verbatim", () => {
    const macro = '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[<div>not html</div>]]></ac:plain-text-body></ac:structured-macro>';
    const out = storageToText(`<p>${macro}</p>`);
    expect(out).toContain("```");
    expect(out).toContain("<div>not html</div>");
  });

  it("renders the status macro as [TITLE]", () => {
    const macro = '<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">IN PROGRESS</ac:parameter></ac:structured-macro>';
    expect(storageToText(`<p>Status: ${macro}</p>`)).toContain("[IN PROGRESS]");
  });

  it("drops unknown macros but keeps their title parameter", () => {
    const macro = '<ac:structured-macro ac:name="unknown"><ac:parameter ac:name="title">A Macro</ac:parameter></ac:structured-macro>';
    const out = storageToText(`<p>${macro}</p>`);
    expect(out).toContain("A Macro");
    expect(out).not.toContain("ac:structured-macro");
  });

  it("renders ac:image as an image marker with the attachment filename", () => {
    const img = '<ac:image ac:align="center"><ri:attachment ri:filename="Screenshot 2026-10-23.png" /></ac:image>';
    expect(storageToText(`<p>${img}</p>`)).toContain("[image: Screenshot 2026-10-23.png]");
  });

  it("renders ac:link via its title parameter", () => {
    const link = '<ac:link><ri:page ri:content-title="Decision" /></ac:link>';
    expect(storageToText(`<p>See ${link}</p>`)).toContain("Decision");
  });

  it("renders href links with their URL", () => {
    expect(storageToText('<p><a href="https://x.atlassian.net/wiki/x/1">tiny</a></p>')).toContain("tiny");
    expect(storageToText('<p><a href="https://x.atlassian.net/wiki/x/1">tiny</a></p>')).toContain("(https://x.atlassian.net/wiki/x/1)");
  });

  it("decodes HTML entities", () => {
    expect(storageToText("<p>a &amp; b &lt;c&gt;</p>")).toContain("a & b <c>");
  });

  it("strips local-id and style attributes", () => {
    const out = storageToText('<p local-id="592227c5" style="margin-left: 30.0px;">text</p>');
    expect(out).toBe("text");
  });

  it("empty input is empty output", () => {
    expect(storageToText("")).toBe("");
  });

  it("empty self-closing paragraph stays empty", () => {
    expect(storageToText('<p local-id="36191e379011" />')).toBe("");
  });
});
