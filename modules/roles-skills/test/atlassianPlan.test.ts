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

  it("v2: offers to interrogate the plan, and Jira tickets get status moves plus a branch/commit flow", () => {
    const skill = DEFAULT_SKILLS.find((s) => s.id === "atlassian-plan");
    expect(skill!.version).toBe(2);
    // (c) the interrogate offer is mandatory for every ticket-based plan
    expect(skill!.body).toContain("Always offer to interrogate the plan");
    // (a)/(b) status moves via the helper + gated transition, at plan approval and at build end
    expect(skill!.body).toContain("jira_move_status");
    expect(skill!.body).toContain("jira_transition");
    expect(skill!.body).toContain("end of the build");
    // (d) branch from the current branch, commit when done, never push
    expect(skill!.body).toContain("create a branch from the current branch");
    expect(skill!.body).toContain("commit the work on that branch");
    expect(skill!.body).toContain("Never push");
  });

  it("is bound to the lead role in the default roles.yaml", () => {
    expect(DEFAULT_ROLES_YAML).toContain("atlassian-plan");
    // a user roles.yaml that omits it still gets the skill through the default lead row
    const cfg = loadEffectiveConfig({ "roles.yaml": "version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    skills: [project-health]\n" }, {}, {}, { trusted: true });
    expect(cfg.skills.map((s) => s.id)).toContain("atlassian-plan");
  });
});
