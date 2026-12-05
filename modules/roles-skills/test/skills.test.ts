import { describe, expect, it } from "vitest";
import { baseHashFor, hashBody, parseSkillMd, resolveSkills, serializeSkillMd, shippedSkill } from "../src/api.js";
import { DEFAULT_SKILLS } from "../src/api.js";
import type { RoleDef } from "@stewart/config";

const role = (over: Partial<RoleDef> = {}): RoleDef => ({
  id: "r", enabled: true, skills: [], tools: [], writePaths: [], turnBudget: 25, ...over,
});

const skillMd = (id: string, body: string, baseHash?: string) =>
  `---\nid: ${id}\ndescription: d\nversion: 1${baseHash ? `\nbaseHash: ${baseHash}` : ""}\n---\n${body}\n`;

describe("parseSkillMd / serializeSkillMd", () => {
  it("round-trips frontmatter and body", () => {
    const text = serializeSkillMd({ id: "s1", description: "desc", defaultRoles: ["a"], version: 3, baseHash: "h" }, "do things");
    const { meta, body } = parseSkillMd(text, "x");
    expect(meta).toMatchObject({ id: "s1", description: "desc", defaultRoles: ["a"], version: 3, baseHash: "h" });
    expect(body).toBe("do things");
  });

  it("tolerates missing frontmatter", () => {
    const { meta, body } = parseSkillMd("plain body", "fb");
    expect(meta.id).toBe("fb");
    expect(body).toBe("plain body");
  });
});

describe("resolveSkills", () => {
  it("returns shipped skills with no layers", () => {
    const skills = resolveSkills({}, undefined);
    expect(skills.length).toBe(DEFAULT_SKILLS.length);
    expect(skills.every((s) => s.source === "shipped")).toBe(true);
  });

  it("unedited copy (body hash == baseHash) tracks the shipped body", () => {
    const shipped = shippedSkill("tdd")!;
    const user = { "skills/tdd.md": skillMd("tdd", shipped.body, hashBody(shipped.body)) };
    const s = resolveSkills(user, undefined).find((x) => x.id === "tdd")!;
    expect(s.source).toBe("shipped");
    expect(s.body).toBe(shipped.body);
  });

  it("edited copy keeps its body and flags updateAvailable when shipped moved", () => {
    const user = { "skills/tdd.md": skillMd("tdd", "my custom tdd", "oldhash") };
    const s = resolveSkills(user, undefined).find((x) => x.id === "tdd")!;
    expect(s).toMatchObject({ source: "user", edited: true, body: "my custom tdd", updateAvailable: true });
  });

  it("edited copy up to date with shipped shows no update badge", () => {
    const shipped = shippedSkill("tdd")!;
    const user = { "skills/tdd.md": skillMd("tdd", "edited body", hashBody(shipped.body)) };
    const s = resolveSkills(user, undefined).find((x) => x.id === "tdd")!;
    expect(s.updateAvailable).toBe(false);
  });

  it("user-created skills appear without a shipped counterpart", () => {
    const s = resolveSkills({ "skills/mine.md": skillMd("mine", "custom") }, undefined).find((x) => x.id === "mine")!;
    expect(s).toMatchObject({ source: "user", edited: false, body: "custom" });
  });

  it("project skills override user and shipped", () => {
    const s = resolveSkills(
      { "skills/tdd.md": skillMd("tdd", "user body") },
      { "skills/tdd.md": skillMd("tdd", "project body") },
    ).find((x) => x.id === "tdd")!;
    expect(s).toMatchObject({ source: "project", body: "project body" });
  });

  it("baseHashFor returns the shipped body hash", () => {
    expect(baseHashFor("tdd")).toBe(hashBody(shippedSkill("tdd")!.body));
    expect(baseHashFor("nonexistent")).toBeUndefined();
  });
});

describe("code-health skill", () => {
  const body = () => shippedSkill("code-health")!.body;
  it("ships with a non-empty body distinct from code-review", () => {
    expect(body().length).toBeGreaterThan(50);
    expect(body()).not.toBe(shippedSkill("code-review")!.body);
  });
  it("returns undefined for an unknown skill id", () => {
    expect(shippedSkill("no-such-skill")).toBeUndefined();
  });
  it("names both modes, the scale and the bands", () => {
    for (const x of ["score", "issues", "10", "9.5", "Green", "Yellow", "Red"]) expect(body()).toContain(x);
  });
  it("covers every input scope", () => {
    for (const x of ["file", "folder", "line", "function", "code block"]) expect(body().toLowerCase()).toContain(x);
  });
  it("states it is an approximation and read-only", () => {
    expect(body().toLowerCase()).toContain("approximat");
    expect(body().toLowerCase()).toContain("do not edit");
  });
  it("measures with CodeMetrics and restricts RunTerminal to the Project checks task", () => {
    expect(body()).toContain("CodeMetrics");
    expect(body()).toContain("Project checks");
    expect(body()).toContain("RunTerminal only inside a Project checks task");
    expect(body()).not.toContain("edit the file");
  });

  it("is project-agnostic", () => {
    expect(body()).not.toContain("REFACTORING.md");
    expect(body()).not.toContain("Stewart");
  });

  it("contains the exact output line formats", () => {
    expect(body()).toContain("path:line | smell | high/med/low | refactor");
    expect(body()).toContain("/10 (");
  });
  it("stays under the size budget", () => {
    expect(body().length).toBeLessThan(2900);
  });
  it("covers listed-file scope and the supplied health JSON contract", () => {
    expect(body()).toContain("every listed file");
    expect(body()).toContain("required JSON contract supplied in the task");
    expect(body()).toContain("declared file or path:start-end scope");
  });
  it("ships version 6 with citation-path guidance, cross-file search, band cap, leak/security smells, opaque bundles and multi-gate checks", () => {
    expect(shippedSkill("code-health")!.version).toBe(6);
    expect(body()).toContain('write alternatives as "a.ts or b.ts", never "a.ts/b.ts"');
    expect(body()).toContain('Mark each suggested new file as "proposed: <path>", one marker per path');
    expect(body()).toContain("Run Search repo-wide");
    expect(body()).toContain("Yellow (<=9.4)");
    expect(body()).toContain("unremoved listeners");
    expect(body()).toContain("weak nonces");
    expect(body()).toContain("minified bundles as opaque");
    expect(body()).toContain("typecheck");
    expect(body()).toContain("never skip on an assumed constraint");
  });
  it("checks intent and behavior before scoring defects", () => {
    for (const rule of ["producer to consumer", "contradictory tests", "Exclude deliberate faults", "checks []"]) expect(body()).toContain(rule);
    expect(body()).not.toContain("ignore standard idioms and test fixtures");
  });
});

describe("project-health skill", () => {
  const body = () => shippedSkill("project-health")!.body;
  it("routes file batches to the auditor, project checks to the tester, and merges via health_report", () => {
    expect(body()).toContain("auditor");
    expect(body()).toContain("tester");
    expect(body()).toContain("health_report");
    expect(body()).not.toContain("reviewer");
  });
  it("gets batches from health_batches instead of manual packing", () => {
    expect(body()).toContain("health_batches");
    expect(body()).not.toContain("call ListCodeFiles");
  });
  it("ships version 5 with multi-gate checks, headline verification, regression scan and band cap", () => {
    expect(shippedSkill("project-health")!.version).toBe(5);
    expect(body()).toContain("typecheck");
    expect(body()).toContain("never skip a gate on an assumed constraint");
    expect(body()).toContain("Search and ReadFile");
    expect(body()).toContain("prior health report");
    expect(body()).toContain("Yellow (<=9.4)");
    expect(body()).not.toContain("Stewart");
    expect(body()).not.toContain("REFACTORING.md");
  });
  it("keeps partial coverage, missing gates and uncertain regressions visible", () => {
    for (const rule of ["never upgrade partial", "manual reads separately", "build/package", "never infer pass", "newly discovered is not regressed"]) expect(body()).toContain(rule);
  });
});

describe("pipeline skills", () => {
  const ids = ["interview-me", "planning-and-task-breakdown", "lean-build", "doubt-driven-development", "idea-refine", "spec-driven-development", "incremental-implementation", "debugging-and-error-recovery", "constraint-driven-development", "code-simplification", "findings-triage", "goal-check"];
  it("ships every golden-pipeline skill once, with a bounded body", () => {
    for (const id of ids) {
      const hits = DEFAULT_SKILLS.filter((s) => s.id === id);
      expect(hits, id).toHaveLength(1);
      expect(hits[0].body.length, id).toBeGreaterThan(200);
      expect(hits[0].body.length, id).toBeLessThan(2000);
    }
  });
  it("has unique ids across all shipped skills", () => {
    expect(new Set(DEFAULT_SKILLS.map((s) => s.id)).size).toBe(DEFAULT_SKILLS.length);
  });
  it("does not ship a skill that is missing from the list", () => {
    expect(DEFAULT_SKILLS.some((s) => s.id === "not-a-skill")).toBe(false);
  });
});
