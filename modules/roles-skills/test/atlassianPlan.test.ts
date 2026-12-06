// M4: the atlassian-plan skill ships in DEFAULT_SKILLS and is bound to the lead role.
import { describe, expect, it } from "vitest";
import { DEFAULT_SKILLS } from "../src/defaults/skills.js";
import { DEFAULT_ROLES_YAML } from "../src/defaults/roles.js";
import { loadEffectiveConfig } from "../src/effective.js";

describe("atlassian-plan skill", () => {
  it("is a shipped skill with a bounded body", () => {
    const skill = DEFAULT_SKILLS.find((s) => s.id === "atlassian-plan");
    expect(skill).toBeTruthy();
    expect(skill!.description).toBeTruthy();
    expect(skill!.body.length).toBeGreaterThan(100);
    expect(skill!.body).toContain("plan_write");
    expect(skill!.body).toContain("atlassian_connect");
    expect(skill!.body).toContain("Never state a field or requirement you did not read");
  });

  it("is bound to the lead role in the default roles.yaml", () => {
    expect(DEFAULT_ROLES_YAML).toContain("atlassian-plan");
    // a user roles.yaml that omits it still gets the skill through the default lead row
    const cfg = loadEffectiveConfig({ "roles.yaml": "version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    skills: [project-health]\n" }, {}, {}, { trusted: true });
    expect(cfg.skills.map((s) => s.id)).toContain("atlassian-plan");
  });
});
