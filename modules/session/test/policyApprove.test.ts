import { describe, expect, it } from "vitest";
import type { RoleDef } from "@stewart/config";
import type { ToolPreview } from "@stewart/permissions";
import { policyApprove } from "../src/policyApprove.js";

const role = (over: Partial<RoleDef> = {}): RoleDef => ({
  id: "r", enabled: true, skills: [], tools: ["GenerateImage", "WriteFile"], writePaths: ["docs/**"], turnBudget: 25, ...over,
});

describe("policyApprove", () => {
  const call = { id: "c1", name: "GenerateImage", arguments: {} };
  const otherWithPath = (path: string): ToolPreview => ({ kind: "other", category: "OTHER", path });

  it("rejects an other preview whose path is outside writePaths without calling the gate", async () => {
    let gated = 0;
    const approve = policyApprove(role(), async () => {
      gated++;
      return { kind: "approved" } as never;
    });
    const r = await approve(call, otherWithPath("src/a.png"));
    expect(r).toMatchObject({ kind: "rejected", reason: expect.stringContaining("outside this role's writePaths") });
    expect(gated).toBe(0);
  });

  it("passes an in-fence other preview to the gate", async () => {
    let gated = 0;
    const approve = policyApprove(role(), async () => {
      gated++;
      return { kind: "approved" } as never;
    });
    await approve(call, otherWithPath("docs/a.png"));
    expect(gated).toBe(1);
  });

  it("passes an other preview without a path through as a non-write action", async () => {
    let gated = 0;
    const approve = policyApprove(role(), async () => {
      gated++;
      return { kind: "approved" } as never;
    });
    await approve(call, { kind: "other", category: "OTHER" });
    expect(gated).toBe(1);
  });
});
