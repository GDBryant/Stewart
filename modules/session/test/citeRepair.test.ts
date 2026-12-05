import { describe, expect, it } from "vitest";
import type { CheckResult, Evidence } from "@stewart/tasks";
import { citeHint, repairPlan } from "../src/citeRepair.js";

const res = (...evidence: Evidence[]): CheckResult => ({ passed: evidence.every((e) => e.ok), evidence });
const ev = (code: Evidence["code"], detail: string, cite?: Evidence["cite"], ok = false): Evidence => ({ code, ok, detail, ...(cite ? { cite } : {}) });

describe("citeHint", () => {
  it("includes the project root and remount mappings", () => {
    const hint = citeHint(res(ev("citation_remounted", "cited: x/a.ts → one/x/a.ts (remounted)", { token: "x/a.ts", resolved: "one/x/a.ts" }, true)), "/p");
    expect(hint).toBe("project-root=/p — cite files as paths relative to this root\nx/a.ts → one/x/a.ts");
  });
  it("includes ambiguous candidates", () => {
    const cite = { token: "x/a.ts", candidates: ["one/x/a.ts", "two/x/a.ts"] };
    const hint = citeHint(res(ev("citation_missing", "ambiguous", cite)), "/p");
    expect(hint).toContain("x/a.ts is ambiguous: one/x/a.ts | two/x/a.ts");
  });
  it("treats a hinted structured health path as a citation issue", () => {
    const cite = { token: "swebench/main.ts", resolved: "packages/evals/src/swebench/main.ts" };
    const hint = citeHint(res(ev("health_invalid", "missing file", cite)), "/p");
    expect(hint).toContain("swebench/main.ts → packages/evals/src/swebench/main.ts");
  });
  it("omits the root line for a dot base", () => {
    const cite = { token: "x/a.ts", resolved: "one/x/a.ts" };
    expect(citeHint(res(ev("citation_remounted", "remounted", cite, true)), ".")).toBe("x/a.ts → one/x/a.ts");
  });
  it("returns undefined for non-citation failures and for hints with no lines", () => {
    expect(citeHint(res(ev("no_read", "no file was read")), "/p")).toBeUndefined();
    expect(citeHint(res(ev("citation_missing", "missing citation: x/a.ts", { token: "x/a.ts" })), ".")).toBeUndefined();
  });
});

describe("repairPlan", () => {
  const missing = ev("citation_missing", "missing citation: src/nofile.ts", { token: "src/nofile.ts" });
  it("plans the existing health format repair", () => {
    const bad = ev("health_invalid", "health report: invalid JSON");
    const plan = repairPlan(res(bad), true, undefined, "invalid report");
    expect(plan?.reason).toBe("health report format");
    expect(plan?.instruction).toContain("Rewrite the previous reply into the required health-report format");
  });
  it("does not repair a health missing-file error without a resolution", () => {
    const bad = ev("health_invalid", "health report: missing file src/a.ts");
    expect(repairPlan(res(bad), true, undefined, "invalid report")).toBeNull();
  });
  it("repairs a health missing-file error when a unique resolution is known", () => {
    const bad = ev("health_invalid", "health report: missing file a.ts (did you mean src/a.ts?)", { token: "a.ts", resolved: "src/a.ts" });
    const plan = repairPlan(res(bad), true, "a.ts → src/a.ts", "invalid report");
    expect(plan?.instruction).toContain("a.ts → src/a.ts");
  });
  it("plans a citation repair for a plain cites task", () => {
    const plan = repairPlan(res(missing), false, "project-root=/p", "failed");
    expect(plan?.reason).toBe("citations");
    expect(plan?.instruction).toContain("failed the citation check");
    expect(plan?.instruction).toContain("project-root=/p");
  });
  it("rejects mixed failures that include a non-repairable citation line error", () => {
    const badLine = ev("citation_bad_line", "bad line citation: src/a.ts:99");
    expect(repairPlan(res(missing, badLine), false, undefined, "failed")).toBeNull();
  });
  it("rejects denied external citations and scope coverage failures", () => {
    expect(repairPlan(res(ev("citation_external_denied", "external citation denied: x/y.ts")), false, undefined, "failed")).toBeNull();
    expect(repairPlan(res(ev("health_invalid", "health report: scope not covered: src/a.ts")), true, undefined, "failed")).toBeNull();
  });
  it("returns null when nothing failed", () => {
    expect(repairPlan({ passed: true, evidence: [] }, false, undefined, "failed")).toBeNull();
  });
});
