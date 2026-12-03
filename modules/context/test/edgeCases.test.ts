import { describe, expect, it } from "vitest";
import { fakeHost } from "@stewart/kernel";
import { IMAGE_LIMITS, loadProjectContext, normalizeImages, parseImageData } from "../src/api.js";

describe("parseImageData", () => {
  it("splits data URIs and defaults bare base64 to png", () => {
    expect(parseImageData("data:image/webp;base64,QUJD")).toEqual({ mediaType: "image/webp", base64: "QUJD" });
    expect(parseImageData("QUJD")).toEqual({ mediaType: "image/png", base64: "QUJD" });
    expect(parseImageData("data:image/png;base64,a\nb")).toEqual({ mediaType: "image/png", base64: "a\nb" });
  });
});

const b64 = (bytes: number[]) => Buffer.from([...bytes, 0, 0, 0, 0, 0, 0, 0, 0]).toString("base64");
const PNG = b64([0x89, 0x50, 0x4e, 0x47]);
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0]);

describe("normalizeImages", () => {
  it("normalizes to data URIs and drops over-limit images and extras", () => {
    const huge = PNG + "A".repeat(Math.ceil((IMAGE_LIMITS.maxBytes + 1) / 0.75) + 4);
    const r = normalizeImages([PNG, huge, `data:image/png;base64,${PNG}`]);
    expect(r.images).toEqual([`data:image/png;base64,${PNG}`, `data:image/png;base64,${PNG}`]);
    expect(r.dropped).toBe(1);
    const many = normalizeImages(Array.from({ length: IMAGE_LIMITS.maxPerMessage + 2 }, () => PNG));
    expect(many.images).toHaveLength(IMAGE_LIMITS.maxPerMessage);
    expect(many.dropped).toBe(2);
  });

  it("corrects a mislabeled media type from the bytes", () => {
    expect(normalizeImages([`data:image/png;base64,${JPEG}`]).images).toEqual([`data:image/jpeg;base64,${JPEG}`]);
    expect(normalizeImages([JPEG]).images).toEqual([`data:image/jpeg;base64,${JPEG}`]);
  });

  it("drops payloads that are not images", () => {
    const r = normalizeImages(["data:image/png;base64,QUJD", "!!!", ""]);
    expect(r).toEqual({ images: [], dropped: 3 });
  });
});

describe("loadProjectContext", () => {
  it("appends AGENTS.md and MEMORY.md in order, truncated to the limit", async () => {
    const { host } = fakeHost({ "AGENTS.md": "A".repeat(5000), "MEMORY.md": "mem" });
    const out = await loadProjectContext(host);
    expect(out).toContain("# Project instructions (AGENTS.md)");
    expect(out).toContain("# Project memory (MEMORY.md)");
    expect(out.indexOf("AGENTS.md")).toBeLessThan(out.indexOf("MEMORY.md"));
    expect(out.length).toBeLessThan(5000 + 4000);
    expect(out).toContain("A".repeat(4000));
  });

  it("names the real workspace root, where the CLI and commands run", async () => {
    const { host } = fakeHost({}, { roots: ["/real/project"] });
    const out = await loadProjectContext(host);
    expect(out).toContain("Project root: /real/project");
    expect(out).toContain("workspace-relative");
    expect(out).toContain("Claude CLI all run in the project root");
    expect(out).not.toContain("temporary");
  });

  it("reports an unavailable root instead of inferring one", async () => {
    const { host } = fakeHost({}, { roots: [] });
    const out = await loadProjectContext(host);
    expect(out).toContain("Project root unavailable");
    expect(out).not.toContain("Project root: .");
  });

  it("keeps AGENTS.md when the root lookup rejects", async () => {
    const { host } = fakeHost({ "AGENTS.md": "instr" });
    host.workspace.roots = async () => {
      throw new Error("unavailable");
    };
    const out = await loadProjectContext(host);
    expect(out).toContain("Project root unavailable");
    expect(out).toContain("# Project instructions (AGENTS.md)");
  });

  it("returns only the workspace section when files are absent", async () => {
    const { host } = fakeHost();
    const out = await loadProjectContext(host);
    expect(out).not.toContain("AGENTS.md");
    expect(out).toContain("Project root: /p");
  });
});
