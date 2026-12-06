import { describe, expect, it } from "vitest";
import { DEFAULT_CAPS, capsFor, mergeCapsRecord, userCaps } from "../src/api.js";

describe("userCaps", () => {
  it("returns the user's fields for the model and nothing else", () => {
    expect(userCaps({ modelCaps: { m: { vision: true, numCtx: 8192 } } }, "m")).toEqual({ vision: true, numCtx: 8192 });
  });
  it("is empty for an unknown model, a missing map or no source (absent = unknown, never a default)", () => {
    expect(userCaps({ modelCaps: { m: { vision: true } } }, "other")).toEqual({});
    expect(userCaps({}, "m")).toEqual({});
    expect(userCaps(undefined, "m")).toEqual({});
  });
});

describe("capsFor", () => {
  it("puts the user's fields over DEFAULT_CAPS", () => {
    const c = capsFor({ modelCaps: { m: { tools: "native", imageGen: true, contextTokens: 100 } } }, "m");
    expect(c).toEqual({ ...DEFAULT_CAPS, tools: "native", imageGen: true, contextTokens: 100 });
  });
  it("returns DEFAULT_CAPS for an unknown model, a missing map or no source, as a fresh object", () => {
    for (const src of [{ modelCaps: { m: { vision: true } } }, {}, undefined]) {
      const c = capsFor(src, "x");
      expect(c).toEqual(DEFAULT_CAPS);
      expect(c).not.toBe(DEFAULT_CAPS);
    }
  });
  it("an explicitly undefined field does not override the default", () => {
    expect(capsFor({ modelCaps: { m: { vision: undefined, tools: "none" } } }, "m")).toEqual({ ...DEFAULT_CAPS, tools: "none" });
  });
  it("does not mutate DEFAULT_CAPS", () => {
    capsFor({ modelCaps: { m: { vision: true } } }, "m");
    expect(DEFAULT_CAPS.vision).toBe(false);
  });
});

describe("mergeCapsRecord", () => {
  it("fills gaps under the recorded record; a recorded value (user-set or probed) wins", () => {
    const src = { modelCaps: { m: { vision: true, tools: "unknown" } } };
    expect(mergeCapsRecord(src, "m", { vision: true, tools: "native", contextTokens: 8192 })).toBe(true);
    expect(userCaps(src, "m")).toEqual({ vision: true, tools: "unknown", contextTokens: 8192 });
  });
  it("returns false and leaves the record absent when nothing new is settable", () => {
    const src = { modelCaps: { m: { vision: true } } };
    expect(mergeCapsRecord(src, "m", { vision: false, numCtx: undefined })).toBe(false);
    expect(userCaps(src, "m")).toEqual({ vision: true });
    expect("numCtx" in userCaps(src, "m")).toBe(false);
  });
  it("creates the record for a new model and does not mutate its inputs", () => {
    const src = {};
    const probe = { tools: "native" as const };
    expect(mergeCapsRecord(src, "m", probe)).toBe(true);
    expect(userCaps(src, "m")).toEqual({ tools: "native" });
    expect(probe).toEqual({ tools: "native" });
  });
  it("always preserves a recorded `qualified` record (probes never report it)", () => {
    const src = { modelCaps: { m: { qualified: { agent: { passed: true, at: 1, version: 2 } } } } };
    expect(mergeCapsRecord(src, "m", { tools: "native" })).toBe(true);
    expect(userCaps(src, "m").qualified).toEqual({ agent: { passed: true, at: 1, version: 2 } });
  });
  it("is a no-op for a missing source", () => {
    expect(mergeCapsRecord(undefined, "m", { tools: "native" })).toBe(false);
  });
});
