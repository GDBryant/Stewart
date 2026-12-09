import { describe, expect, it } from "vitest";
import { globToRegex } from "../src/api.js";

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
