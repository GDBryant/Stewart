import { describe, expect, it } from "vitest";
import { meetsHardRequirements, modelSizeB, scoreAssignments, type Candidate } from "../src/api.js";

import { fakeFetcher, fakeHost } from "@stewart/kernel";

const QUALIFIED = { agent: { passed: true, at: 1, version: 2, context: 32000 }, function: { passed: true, at: 1, version: 2, context: 32000 } };
const c = (model: string, caps: Candidate["caps"] = {}, channelType = "ollama", channel = "c1"): Candidate => ({ channel, channelType, model, caps: { qualified: QUALIFIED, ...caps } });
const pick = (role: string, cs: Candidate[]) => scoreAssignments([role], cs).assignments[0];

describe("modelSizeB", () => {
  it("parses sizes from names", () => {
    expect(modelSizeB("gemma4:e4b")).toBe(4);
    expect(modelSizeB("llama3.1:8b")).toBe(8);
    expect(modelSizeB("qwen3:30b-a3b")).toBe(30);
    expect(modelSizeB("gpt-4o")).toBeUndefined();
    expect(modelSizeB("bubble")).toBeUndefined();
  });
});

describe("scoreAssignments", () => {
  it("prefers the larger reasoning model for the lead", () => {
    const a = pick("lead", [c("gemma4:e4b"), c("qwen3:32b", { reasoning: true, tools: "native" })]);
    expect(a.model).toBe("qwen3:32b");
    expect(a.reason).toContain("reasoning");
  });

  it("warns instead of hiding a small lead model", () => {
    const a = pick("lead", [c("gemma4:e4b")]);
    expect(a.model).toBe("gemma4:e4b");
    expect(a.warnings.join()).toMatch(/B\+ recommended/);
  });

  it("applies the default profile to roles without a shipped profile", () => {
    const r = scoreAssignments(["some-custom-role"], [c("m:8b", { tools: "native" })]);
    expect(r.assignments[0].role).toBe("some-custom-role");
    expect(scoreAssignments(["some-custom-role"], [c("m:8b", { tools: "none" })]).unfilled[0].role).toBe("some-custom-role");
  });

  it("excludes models without tool support from tool roles", () => {
    expect(scoreAssignments(["lead"], [c("x:30b", { tools: "none" })]).unfilled[0].role).toBe("lead");
    expect(meetsHardRequirements("lead", c("x", { tools: "none" }))).toBe(false);
    expect(meetsHardRequirements("lead", c("x"))).toBe(true);
  });

  it("reports no models available", () => {
    expect(scoreAssignments(["tester"], []).unfilled).toEqual([{ role: "tester", reason: "no models available" }]);
  });

  it("uses a single model for every role when only one exists", () => {
    const r = scoreAssignments(["orchestrator", "tester", "document-writer"], [c("only:14b")]);
    expect(new Set(r.assignments.map((x) => x.model))).toEqual(new Set(["only:14b"]));
    expect(r.assignments).toHaveLength(3);
  });

  it("spreads load to a near-equal second model", () => {
    const roles = ["general-worker", "tester", "lead", "investigator"];
    const r = scoreAssignments(roles, [c("a:14b"), c("b:14b")]);
    expect(new Set(r.assignments.map((x) => x.model)).size).toBe(2);
  });

  it("prefers coding models for the lead", () => {
    expect(pick("lead", [c("llama3:70b"), c("qwen2.5-coder:32b")]).model).toBe("qwen2.5-coder:32b");
  });

  it("prefers the cheap small model for the auditor but still requires tools", () => {
    expect(pick("auditor", [c("qwen3:30b", { tools: "native", reasoning: true }), c("gemma4:e4b", { tools: "native" })]).model).toBe("gemma4:e4b");
    expect(scoreAssignments(["auditor"], [c("x:8b", { tools: "none" })]).unfilled[0].role).toBe("auditor");
  });

  it("treats hosted models with no size as large and penalises small context", () => {
    const hosted = pick("lead", [c("gpt-x", { tools: "native", contextTokens: 200_000 }, "openai-compatible")]);
    expect(hosted.warnings.filter((w) => w.includes("context") || w.includes("recommended"))).toEqual([]);
    expect(scoreAssignments(["lead"], [c("m:16b", { contextTokens: 2048 })]).unfilled[0].reason).toContain("context 2048 < 32000");
  });
});

describe("perf and cost scoring", () => {
  const perf = (p: Partial<import("../src/channels/types.js").ModelPerf>) => ({ benchedAt: 1, benchVersion: 1, ...p });

  it("hard-filters on measured edit and tool reliability, warns when unknown", () => {
    const badEdit = c("a:30b", { tools: "native", perf: perf({ editOk: false, toolReliability: 1 }) });
    expect(scoreAssignments(["lead"], [badEdit]).unfilled[0].reason).toContain("edit bench");
    const flaky = c("b:30b", { tools: "native", perf: perf({ editOk: true, toolReliability: 0.5 }) });
    expect(scoreAssignments(["lead"], [flaky]).unfilled[0].reason).toContain("tool reliability");
    const unknown = c("c:30b", { tools: "native" });
    const r = scoreAssignments(["lead"], [unknown]);
    expect(r.unfilled).toEqual([]);
    expect(r.assignments[0].warnings.join(" ")).toContain("not measured");
  });

  it("rewards measured speed and reliability in the reason text", () => {
    const fast = c("a:30b", { tools: "native", perf: perf({ tokPerSec: 80, toolReliability: 1, editOk: true }) });
    const r = scoreAssignments(["lead"], [fast]);
    expect(r.assignments[0].reason).toContain("80 tok/s");
    expect(r.assignments[0].reason).toContain("tool 3/3");
    expect(r.assignments[0].reason).toContain("edit ok");
  });

  it("weighs interactive roles toward faster models", () => {
    const slowBig = c("big:70b", { tools: "native", reasoning: true, perf: perf({ tokPerSec: 5 }) }, "openai-compatible", "c2");
    const fastSmall = c("small:8b", { tools: "native", perf: perf({ tokPerSec: 90 }) });
    expect(pick("lead", [slowBig, fastSmall]).model).toBe("small:8b");
  });

  it("penalises cost by sensitivity and reorders on priorities", () => {
    const pricey = { ...c("p:70b", { tools: "native", reasoning: true }, "openai-compatible", "c2"), costTier: "high" as const, costBlended: 20 };
    const free = { ...c("f:8b", { tools: "native" }), costTier: "free" as const, costBlended: 0 };
    expect(pick("lead", [pricey, free]).model).toBe("f:8b");
    const strong = { ...c("p", { tools: "native", reasoning: true }, "openai-compatible", "c2"), costTier: "high" as const, costBlended: 20 };
    const local = { ...c("f:30b", { tools: "native" }), costTier: "free" as const, costBlended: 0 };
    const costLow = scoreAssignments(["lead"], [strong, local], { priorities: { speed: 2, cost: 1, quality: 2 } });
    const costHigh = scoreAssignments(["lead"], [strong, local], { priorities: { speed: 2, cost: 3, quality: 2 } });
    expect(costLow.assignments[0].model).toBe("p");
    expect(costHigh.assignments[0].model).toBe("f:30b");
  });

  it("an unpriced hosted candidate (no price, no costTier) is not the free/cost tier 0 (M5)", () => {
    // Same strength; the unknown-price hosted model must not beat a truly free local one on cost.
    const unpriced = c("h:30b", { tools: "native" }, "openai-compatible", "c2");
    const free = { ...c("f:30b", { tools: "native" }), costTier: "free" as const, costBlended: 0 };
    const costHigh = scoreAssignments(["lead"], [unpriced, free], { priorities: { speed: 2, cost: 3, quality: 2 } });
    expect(costHigh.assignments[0].model).toBe("f:30b");
  });

  it("warns when a local model likely exceeds memory", () => {
    const huge = c("huge:110b", { tools: "native" });
    const r = scoreAssignments(["tester"], [huge], { hardware: { os: "linux", ramGb: 16 } });
    expect(r.assignments[0].warnings.join(" ")).toContain("GB available");
  });
});

describe("secondary proposals", () => {
  it("proposes the strongest other qualified candidate for escalation, not the cheapest", () => {
    const primary = c("big:70b", { tools: "native", reasoning: true, contextTokens: 131_072 });
    const mid = c("qwen3:32b", { tools: "native", reasoning: true });
    const small = c("gemma4:e4b", { tools: "native" });
    const a = pick("lead", [primary, small, mid]);
    expect(a.model).toBe("big:70b");
    expect(a.secondary).toEqual({ channel: "c1", model: "qwen3:32b" });
  });

  it("keeps the cheapest qualified candidate for non-lead roles, even when a stronger one exists", () => {
    const primary = c("a:8b", { tools: "native" });
    const strongPricey = { ...c("b:70b", { tools: "native", reasoning: true }, "openai-compatible", "c2"), costTier: "high" as const, costBlended: 30 };
    const free = { ...c("d:4b", { tools: "native" }), costTier: "free" as const, costBlended: 0 };
    for (const role of ["reviewer", "auditor"]) {
      const a = pick(role, [primary, strongPricey, free]);
      expect(a.secondary).toEqual({ channel: "c1", model: "d:4b" });
    }
  });

  it("proposes no secondary when no other candidate qualifies", () => {
    const failed = { agent: { passed: false, at: 1, version: 2, context: 32000 }, function: { passed: false, at: 1, version: 2, context: 32000 } };
    const a = pick("lead", [c("only:32b", { tools: "native" }), c("bad:32b", { tools: "none", qualified: failed })]);
    expect(a.secondary).toBeUndefined();
  });
});

describe("lead long-context scoring", () => {
  it("rewards a wide window and warns below 64k", () => {
    const a = pick("lead", [c("m:32b", { tools: "native", reasoning: true })]);
    expect(a.warnings.join(" ")).toContain("long sessions will compact often");
    const wide = pick("lead", [c("m:32b", { tools: "native", reasoning: true, contextTokens: 200_000 })]);
    expect(wide.warnings.join(" ")).not.toContain("compact often");
  });

  it("reads the window from the qualification record when caps lack one", () => {
    const small = c("m:16b", { tools: "native", reasoning: true, qualified: { agent: { passed: true, at: 1, version: 2, context: 2048 }, function: { passed: true, at: 1, version: 2, context: 2048 } } });
    const r = scoreAssignments(["lead"], [small]);
    expect(r.unfilled[0].reason).toContain("context 2048 < 32000");
  });
});

describe("default-profile role assignment", () => {
  it("assigns to a tool-capable model", () => {
    expect(scoreAssignments(["custom"], [c("m:30b", { tools: "native" })]).unfilled).toEqual([]);
  });
  it("is unfilled with no models or no tool support", () => {
    expect(scoreAssignments(["custom"], []).unfilled[0].reason).toBe("no models available");
    expect(scoreAssignments(["custom"], [c("m:30b", { tools: "none" })]).unfilled[0].role).toBe("custom");
  });
});

describe("golden pipeline role profiles", () => {
  const strong = { ...c("p", { tools: "native", reasoning: true }, "openai-compatible", "c2"), costTier: "high" as const, costBlended: 20 };
  const local = { ...c("f:30b", { tools: "native" }), costTier: "free" as const, costBlended: 0 };
  it("sends thinking roles to the strong model and builder/documenter to the cheap one", () => {
    for (const role of ["planner", "interrogator", "spec-writer", "investigator", "reviewer"]) expect(pick(role, [strong, local]).model, role).toBe("p");
    for (const role of ["builder", "documenter"]) expect(pick(role, [strong, local]).model, role).toBe("f:30b");
  });
  it("assigns every golden role with one model; refuses without tools", () => {
    const roles = ["lead", "explorer", "reviewer", "auditor", "tester", "planner", "interrogator", "spec-writer", "builder", "investigator", "documenter"];
    const r = scoreAssignments(roles, [c("only:14b", { tools: "native" })]);
    expect(r.assignments).toHaveLength(roles.length);
    expect(r.unfilled).toEqual([]);
    expect(scoreAssignments(["builder", "documenter"], [c("x:14b", { tools: "none" })]).unfilled).toHaveLength(2);
  });
});

describe("scoreAssignments characterization", () => {
  it("freezes full output for representative rosters", () => {
    const roster = [c("gemma4:e4b"), c("qwen3:32b", { reasoning: true, tools: "native" })];
    expect(scoreAssignments(["lead", "auditor"], roster)).toMatchInlineSnapshot(`
      {
        "assignments": [
          {
            "channel": "c1",
            "model": "qwen3:32b",
            "reason": "native tools, reasoning, local/free, agent qualified",
            "role": "lead",
            "score": 23,
            "secondary": {
              "channel": "c1",
              "model": "gemma4:e4b",
            },
            "source": "rules",
            "warnings": [
              "context 32000: long sessions will compact often",
              "edit ability not measured",
              "tool reliability not measured",
            ],
          },
          {
            "channel": "c1",
            "model": "qwen3:32b",
            "reason": "fast/cheap, native tools, local/free, agent qualified",
            "role": "auditor",
            "score": 13,
            "secondary": {
              "channel": "c1",
              "model": "gemma4:e4b",
            },
            "source": "rules",
            "warnings": [
              "context 32000 < 32768",
              "tool reliability not measured",
            ],
          },
        ],
        "unfilled": [],
      }
    `);
    expect(scoreAssignments(["lead"], [c("gpt-x", { tools: "native", contextTokens: 200_000 }, "openai-compatible")])).toMatchInlineSnapshot(`
      {
        "assignments": [
          {
            "channel": "c1",
            "model": "gpt-x",
            "reason": "native tools, agent qualified",
            "role": "lead",
            "score": 22.8,
            "secondary": undefined,
            "source": "rules",
            "warnings": [
              "edit ability not measured",
              "tool reliability not measured",
            ],
          },
        ],
        "unfilled": [],
      }
    `);
    expect(scoreAssignments(["lead"], [c("m:16b", { tools: "none", contextTokens: 2048 })])).toMatchInlineSnapshot(`
      {
        "assignments": [],
        "unfilled": [
          {
            "reason": "no model with: tool support",
            "role": "lead",
          },
        ],
      }
    `);
  });
});

describe("lead primary refusal", () => {
  const cases: [string, Candidate, string][] = [
    ["qualification failure", c("x:8b", { qualified: { agent: { passed: false, at: 1, version: 2, context: 32000 } } }), "failed agent qualification"],
    ["low context", c("x:8b", { contextTokens: 2048 }), "context 2048 < 32000"],
    ["no tools", c("x:8b", { tools: "none" }), "tool support"],
    ["failed edit bench", c("x:8b", { tools: "native", perf: { benchedAt: 1, benchVersion: 1, editOk: false } }), "failed edit bench"],
  ];
  it.each(cases)("unfilled when %s", (_name, cand, expected) => {
    const result = scoreAssignments(["lead"], [cand]);
    expect(result.assignments).toEqual([]);
    expect(result.unfilled).toEqual([{ role: "lead", reason: expect.stringContaining(expected) }]);
  });
});
