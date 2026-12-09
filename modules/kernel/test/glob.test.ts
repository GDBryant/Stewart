import { describe, expect, it } from "vitest";
import { globError, globToRegex, matchGlob } from "../src/api.js";

const m = (g: string, p: string) => globToRegex(g).test(p);

describe("globToRegex", () => {
  it("**/ matches zero or more directories", () => {
    expect(m("**/*.ts", "a.ts")).toBe(true);
    expect(m("**/*.ts", "src/x/a.ts")).toBe(true);
    expect(m("src/**/a.ts", "src/a.ts")).toBe(true);
    expect(m("**/*.ts", "a.tsx")).toBe(false);
    expect(m("src/**/a.ts", "srcx/a.ts")).toBe(false);
  });
  it("* and ? stay within a segment; ** crosses", () => {
    expect(m("*.md", "a/b.md")).toBe(false);
    expect(m("a?.md", "ab.md")).toBe(true);
    expect(m("a?.md", "a/.md")).toBe(false);
    expect(m("src/**", "src/a/b")).toBe(true);
  });
  it("supports classes and braces, escaping literals", () => {
    expect(m("[ab].ts", "a.ts")).toBe(true);
    expect(m("[ab].ts", "c.ts")).toBe(false);
    expect(m("*.{ts,js}", "x.js")).toBe(true);
    expect(m("*.{ts,js}", "x.py")).toBe(false);
    expect(m("a.b", "axb")).toBe(false);
  });
  it("throws on unterminated [ or {", () => {
    expect(() => globToRegex("[")).toThrow("unterminated [");
    expect(() => globToRegex("{a")).toThrow("unterminated {");
  });
});

describe("matchGlob (permission path match)", () => {
  it("matches ** across directories and * within a segment", () => {
    expect(matchGlob("docs/**", "docs/a/b/c.md")).toBe(true);
    expect(matchGlob("docs/**", "src/a.md")).toBe(false);
    expect(matchGlob("*.md", "README.md")).toBe(true);
    expect(matchGlob("*.md", "docs/README.md")).toBe(false);
    expect(matchGlob("CHANGELOG*", "CHANGELOG.md")).toBe(true);
    expect(matchGlob("assets/*.svg", "assets/x.svg")).toBe(true);
    expect(matchGlob("assets/*.svg", "assets/a/b.svg")).toBe(false);
  });

  it("`**/` also matches zero directories (root-level files)", () => {
    expect(matchGlob("**/*.md", "README.md")).toBe(true);
    expect(matchGlob("**/*.md", "a/b/foo.md")).toBe(true);
    expect(matchGlob("**/test/**", "test/a.ts")).toBe(true);
    expect(matchGlob("**/test/**", "src/test/a.ts")).toBe(true);
    expect(matchGlob("**/*.test.ts", "a.test.ts")).toBe(true);
    expect(matchGlob("**/test_*", "test_x.py")).toBe(true);
    expect(matchGlob("**/x.ts", "x.ts")).toBe(true);
    expect(matchGlob("**/x.ts", "a/x.ts")).toBe(true);
  });

  it("`**/` does not over-match", () => {
    expect(matchGlob("**/*.md", "foo/md")).toBe(false);
    expect(matchGlob("**/*.md", "a.mdx")).toBe(false);
    expect(matchGlob("**/x.ts", "ax.ts")).toBe(false);
    expect(matchGlob("**/test/**", "attest/a.ts")).toBe(false);
    expect(matchGlob("*.md", "a/b.md")).toBe(false);
  });
});


describe("glob hardening", () => {
  it("translates brace alternatives as globs", () => {
    expect(m("{*.ts,b}", "x.ts")).toBe(true);
    expect(m("{*.ts,b}", "b")).toBe(true);
    expect(m("{a?,b}", "ax")).toBe(true);
    expect(m("{a?,b}", "a")).toBe(false);
    expect(m("src/{a,b}/**", "src/b/x/y")).toBe(true);
  });
  it("negates [!..] and [^..] classes", () => {
    expect(m("[!x].ts", "a.ts")).toBe(true);
    expect(m("[!x].ts", "x.ts")).toBe(false);
    expect(m("[^x].ts", "x.ts")).toBe(false);
    expect(m("[a-c].ts", "b.ts")).toBe(true);
  });
  it("classes never match a slash", () => {
    expect(m("a[^q]b", "a/b")).toBe(false);
    expect(m("a[!q]b", "a/b")).toBe(false);
    expect(m("a[/]b", "a/b")).toBe(false);
    expect(m("a[^q]b", "axb")).toBe(true);
  });
  it("escapes regex specials in literals", () => {
    expect(m("a(b).ts", "a(b).ts")).toBe(true);
    expect(m("a+b", "aab")).toBe(false);
    expect(m("a}b", "a}b")).toBe(true);
  });
  it("matchGlob normalises separators and fails closed", () => {
    expect(matchGlob("src\\**", "./src/a.ts")).toBe(true);
    expect(matchGlob("src/[", "src/a")).toBe(false);
    expect(matchGlob("src/*.{ts,js}", "src/a.js")).toBe(true);
  });
  it("globError reports bad patterns only", () => {
    expect(globError("a/**")).toBeUndefined();
    expect(globError("a[")).toContain("unterminated [");
    expect(globError("a{")).toContain("unterminated {");
  });
});

describe("literal brackets in a pattern", () => {
  it("[[]x[]] matches the literal bracketed name only", () => {
    expect(matchGlob("app/[[]slug[]]/**", "app/[slug]/x")).toBe(true);
    expect(matchGlob("app/[[]slug[]]/**", "app/xslugx/x")).toBe(false);
  });
});
