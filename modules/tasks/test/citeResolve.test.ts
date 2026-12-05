import { describe, expect, it } from "vitest";
import { ancestorsOf, segmentMatch, splitEnumeration, unsafeToken } from "../src/citeResolve.js";

describe("splitEnumeration", () => {
  it("splits two glued filenames", () => {
    expect(splitEnumeration("package.json/tsconfig.json")).toEqual(["package.json", "tsconfig.json"]);
    expect(splitEnumeration("run.ts/workspace.ts")).toEqual(["run.ts", "workspace.ts"]);
  });
  it("cuts after every extension-bearing non-final segment", () => {
    expect(splitEnumeration("a/b.ts/c/d.ts")).toEqual(["a/b.ts", "c/d.ts"]);
  });
  it("does not split an ordinary path", () => {
    expect(splitEnumeration("src/a.ts")).toBeNull();
    expect(splitEnumeration("packages/protocol/src/index.ts")).toBeNull();
  });
  it("does not split a dotted version directory", () => {
    expect(splitEnumeration("v1.2/x.ts")).toBeNull();
  });
});

describe("segmentMatch", () => {
  it("matches ordered token directory segments with gaps", () => {
    expect(segmentMatch("protocol/index.ts", "packages/protocol/src/index.ts")).toBe(true);
    expect(segmentMatch("test/protocol.test.ts", "packages/protocol/test/protocol.test.ts")).toBe(true);
  });
  it("rejects mismatched directory segments", () => {
    expect(segmentMatch("wrong-pkg/index.ts", "packages/protocol/src/index.ts")).toBe(false);
  });
  it("rejects a basename-only token", () => {
    expect(segmentMatch("index.ts", "packages/protocol/src/index.ts")).toBe(false);
  });
  it("requires token segment order", () => {
    expect(segmentMatch("src/protocol/index.ts", "packages/protocol/src/index.ts")).toBe(false);
  });
  it("matches a suffix exactly", () => {
    expect(segmentMatch("src/index.ts", "packages/a/src/index.ts")).toBe(true);
  });
});

describe("ancestorsOf", () => {
  it("returns proper ancestors deepest first without the root", () => {
    expect(ancestorsOf(["packages/evals/src/swebench/main.ts"])).toEqual([
      "packages/evals/src/swebench",
      "packages/evals/src",
      "packages/evals",
      "packages",
    ]);
  });
  it("dedupes ancestors across paths", () => {
    expect(ancestorsOf(["a/b/one.ts", "a/b/two.ts"])).toEqual(["a/b", "a"]);
  });
  it("returns no ancestors for a root file", () => {
    expect(ancestorsOf(["package.json"])).toEqual([]);
  });
});

describe("unsafeToken", () => {
  it("rejects parent and empty segments", () => {
    expect(unsafeToken("src/../x.ts")).toBe(true);
    expect(unsafeToken("src//x.ts")).toBe(true);
  });
  it("rejects backslashes and drive prefixes", () => {
    expect(unsafeToken("src\\x.ts")).toBe(true);
    expect(unsafeToken("C:/src/x.ts")).toBe(true);
  });
  it("accepts ordinary relative paths", () => {
    expect(unsafeToken("src/x.ts")).toBe(false);
  });
});
