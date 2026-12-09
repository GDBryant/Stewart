import { describe, expect, it } from "vitest";
import { SelfWriteGuard, effectiveSecurity, hashContent, isProjectFile, loadConfig } from "../src/api.js";
import { effortSchema } from "../src/schema.js";

const role = (id: string, turns = 10) => `version: 1\nitems:\n  - id: ${id}\n    enabled: true\n    skills: []\n    tools: []\n    writePaths: []\n    turnBudget: ${turns}\n`;

describe("loadConfig", () => {
  it("merges user < project roles by id, field by field", () => {
    const c = loadConfig({ "roles.yaml": role("r", 20) }, { "roles.yaml": role("r", 30) }, { "roles.yaml": role("r") }, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles).toHaveLength(1);
    expect(c.roles[0].turnBudget).toBe(30);
  });
  it("does not merge shipped roles into the live list", () => {
    const c = loadConfig({}, undefined, { "roles.yaml": role("shipped") }, { trusted: true });
    expect(c.roles).toEqual([]);
  });
  it("ignores the project layer in an untrusted workspace and says so", () => {
    const c = loadConfig({}, { "roles.yaml": role("r") }, {}, { trusted: false });
    expect(c.roles).toEqual([]);
    expect(c.errors.join()).toMatch(/untrusted/);
  });
  it("does not flag an untrusted workspace that carries no roles or skills", () => {
    const c = loadConfig({}, { "settings.yaml": "version: 1\n" }, {}, { trusted: false });
    expect(c.errors).toEqual([]);
  });
  it("reports schema errors per file and keeps going", () => {
    const c = loadConfig({ "roles.yaml": "version: 1\nitems: 5\n" }, undefined, {}, { trusted: true });
    expect(c.errors[0]).toMatch(/^roles.yaml:/);
  });
});

describe("old v2 yaml still parses", () => {
  it("settings with removed keys are stripped, not rejected", () => {
    const old = `version: 1
maxRunHours: 4
maxWorkerTurnsCeiling: 60
budgets: { quick: { turnMultiplier: 0.4 } }
planGate: true
compaction: { prune: true }
leaseWaitSeconds: 300
maxNestedDispatches: 3
maxReplans: 2
askOnTurnLimit: false
continueQuestionTimeoutMinutes: 5
maxRecoveryDepth: 2
maxRecoveriesPerRun: 4
maxSubTasks: 5
recoverySummaryChars: 500
maxActionsInRecoveryBrief: 20
maxContinuations: 2
maxContinueQuestionsPerRun: 4
costLimit: { perRunUsd: 2 }
skillBudgetTokens: 4000
historyRetentionDays: 7
`;
    const c = loadConfig({ "settings.yaml": old }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.settings.costLimit.perRunUsd).toBe(2);
    expect(c.settings.skillBudgetTokens).toBe(4000);
    expect(c.settings.historyRetentionDays).toBe(7);
    expect("budgets" in c.settings).toBe(false);
  });

  it("runTurnLimit defaults to 60, takes a user value, and rejects non-positive values", () => {
    expect(loadConfig({}, undefined, {}, { trusted: true }).settings.runTurnLimit).toBe(60);
    expect(loadConfig({ "settings.yaml": "version: 1\nrunTurnLimit: 1000\n" }, undefined, {}, { trusted: true }).settings.runTurnLimit).toBe(1000);
    const bad = loadConfig({ "settings.yaml": "version: 1\nrunTurnLimit: 0\n" }, undefined, {}, { trusted: true });
    expect(bad.errors.some((e) => e.startsWith("settings.yaml"))).toBe(true);
  });

  it("roles with fallbackAgent and old role ids load as inert profiles", () => {
    const old = `version: 1
items:
  - id: orchestrator
    enabled: false
    fallbackAgent: a1
    tools: [dispatch, ask_user]
  - id: general-worker
    enabled: false
    skills: [orchestrate]
`;
    const c = loadConfig({ "roles.yaml": old }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles.map((r) => r.id)).toEqual(["orchestrator", "general-worker"]);
    expect("fallbackAgent" in c.roles[0]).toBe(false);
  });

  it("agents with a budget block still parse", () => {
    const old = `version: 1
items:
  - id: a1
    channel: c
    model: m
    budget: { turnFactor: 2 }
`;
    const c = loadConfig({ "agents.yaml": old }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.agents[0].id).toBe("a1");
  });
});

describe("store helpers", () => {
  it("SelfWriteGuard recognises its own writes only; only roles.yaml is a project file", () => {
    const g = new SelfWriteGuard();
    g.recordWrite("a.yaml", "x");
    expect(g.isSelfWrite("a.yaml", "x")).toBe(true);
    expect(g.isSelfWrite("a.yaml", "y")).toBe(false);
    g.recordDelete("a.yaml");
    expect(g.isSelfWrite("a.yaml", "x")).toBe(false);
    expect(hashContent("x")).toBe(hashContent("x"));
    expect(isProjectFile("roles.yaml")).toBe(true);
    expect(isProjectFile("channels.yaml")).toBe(false);
  });

  it("SelfWriteGuard evicts the oldest write past 256 tracked files and re-recording refreshes recency", () => {
    const g = new SelfWriteGuard();
    g.recordWrite("f0.yaml", "x");
    for (let i = 1; i <= 256; i++) g.recordWrite(`f${i}.yaml`, "x");
    expect(g.isSelfWrite("f0.yaml", "x")).toBe(false);
    expect(g.isSelfWrite("f256.yaml", "x")).toBe(true);
    const g2 = new SelfWriteGuard();
    g2.recordWrite("old.yaml", "x");
    for (let i = 0; i < 255; i++) g2.recordWrite(`n${i}.yaml`, "x");
    g2.recordWrite("old.yaml", "x");
    g2.recordWrite("newest.yaml", "x");
    expect(g2.isSelfWrite("n0.yaml", "x")).toBe(false);
    expect(g2.isSelfWrite("old.yaml", "x")).toBe(true);
  });
});

describe("integrations (atlassian sites)", () => {
  const userSettings = `version: 1
integrations:
  atlassian:
    sites:
      - site: acme.atlassian.net
        email: dev@acme.test
`;
  it("parses integrations.atlassian.sites from the user layer", () => {
    const c = loadConfig({ "settings.yaml": userSettings }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.settings.integrations?.atlassian?.sites).toEqual([{ site: "acme.atlassian.net", email: "dev@acme.test" }]);
  });
  it("defaults to no integrations when the user layer omits them", () => {
    expect(loadConfig({}, undefined, {}, { trusted: true }).settings.integrations).toBeUndefined();
  });
  it("a project settings.yaml cannot inject integrations into the merged config", () => {
    const project = `${userSettings}\n  hidden: true\n`;
    const c = loadConfig({ "settings.yaml": userSettings }, { "settings.yaml": project }, {}, { trusted: true });
    expect(c.settings.integrations?.atlassian?.sites).toEqual([{ site: "acme.atlassian.net", email: "dev@acme.test" }]);
  });
  it("a project settings.yaml cannot wipe the user's integrations", () => {
    const project = "version: 1\nintegrations: {}\n";
    const c = loadConfig({ "settings.yaml": userSettings }, { "settings.yaml": project }, {}, { trusted: true });
    expect(c.settings.integrations?.atlassian?.sites).toEqual([{ site: "acme.atlassian.net", email: "dev@acme.test" }]);
  });
});

describe("qualification + role agent/secondary schema", () => {
  it("parses modelCaps.qualified and role kind/needs/agent/secondary with defaults", () => {
    const channels = `version: 1\nitems:\n  - id: c\n    type: ollama\n    modelCaps:\n      m:\n        qualified:\n          agent: { passed: true, at: 1, version: 2, detail: ok }\n          function: { passed: false, at: 2, version: 2 }\n`;
    const roles = `version: 1\nitems:\n  - id: lead\n    enabled: true\n    kind: function\n    needs: { vision: true, minContext: 8000 }\n    agent: a1\n    secondary: a2\n    skills: []\n    tools: []\n    writePaths: []\n    turnBudget: 5\n  - id: plain\n    enabled: true\n    skills: []\n    tools: []\n    writePaths: []\n    turnBudget: 5\n`;
    const c = loadConfig({ "channels.yaml": channels, "roles.yaml": roles }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.channels[0].modelCaps.m.qualified).toMatchObject({ agent: { passed: true, detail: "ok" }, function: { passed: false } });
    expect(c.roles[0]).toMatchObject({ kind: "function", needs: { vision: true, minContext: 8000 }, agent: "a1", secondary: "a2" });
    expect(c.roles[1].kind).toBe("agent");
    expect(c.roles[1].needs).toBeUndefined();
    expect(c.roles[1].secondary).toBeUndefined();
  });

  it("migrates a legacy chain consistent with agent to secondary", () => {
    const roles = `version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    chain: [a1, a2, a3]\n`;
    const c = loadConfig({ "roles.yaml": roles }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles[0].agent).toBe("a1");
    expect(c.roles[0].secondary).toBe("a2");
    expect("chain" in c.roles[0]).toBe(false);
  });

  it("keeps other role fields while migrating a legacy chain", () => {
    const roles = `version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    effort: high\n    chain: [a1, a2, a3]\n`;
    const c = loadConfig({ "roles.yaml": roles }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles[0]).toMatchObject({ agent: "a1", secondary: "a2", effort: "high" });
    expect("chain" in c.roles[0]).toBe(false);
  });

  it("drops a legacy chain whose first entry differs from agent (stale override)", () => {
    const roles = `version: 1\nitems:\n  - id: reviewer\n    enabled: true\n    agent: aif\n    chain: [ollama]\n`;
    const c = loadConfig({ "roles.yaml": roles }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles[0]).toMatchObject({ agent: "aif" });
    expect(c.roles[0].secondary).toBeUndefined();
    expect("chain" in c.roles[0]).toBe(false);
  });

  it("migrates an agent-less legacy chain to agent + secondary", () => {
    const roles = `version: 1\nitems:\n  - id: lead\n    enabled: true\n    chain: [a1, a2]\n`;
    const c = loadConfig({ "roles.yaml": roles }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles[0]).toMatchObject({ agent: "a1", secondary: "a2" });
  });

  it("normalizes secondary: \"\" to absent and keeps an explicit secondary over the chain", () => {
    const roles = `version: 1\nitems:\n  - id: blank\n    enabled: true\n    agent: a1\n    secondary: ""\n  - id: explicit\n    enabled: true\n    agent: a1\n    secondary: a3\n    chain: [a1, a2]\n`;
    const c = loadConfig({ "roles.yaml": roles }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles[0].secondary).toBeUndefined();
    expect(c.roles[1].secondary).toBe("a3");
  });

  it("loads the removed v2 tools mode 'shim' as 'unknown'", () => {
    const channels = `version: 1\nitems:\n  - id: c\n    type: ollama\n    modelCaps:\n      m: { tools: shim }\n      n: { tools: native }\n`;
    const c = loadConfig({ "channels.yaml": channels }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.channels[0].modelCaps.m.tools).toBe("unknown");
    expect(c.channels[0].modelCaps.n.tools).toBe("native");
  });

  it("parses channel settingSources and leaves it undefined by default", () => {
    const channels = `version: 1
items:
  - id: c
    type: claude-cli
    settingSources: "user,project"
  - id: d
    type: claude-cli
`;
    const c = loadConfig({ "channels.yaml": channels }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.channels[0].settingSources).toBe("user,project");
    expect(c.channels[1].settingSources).toBeUndefined();
  });

  it("loads project.yaml verify commands only in trusted workspaces", () => {
    const project = { "project.yaml": "version: 1\nverify: [[pnpm, -r, typecheck], [npm, test]]" };
    const trusted = loadConfig({}, project, {}, { trusted: true });
    expect(trusted.errors).toEqual([]);
    expect(trusted.project.verify).toEqual([["pnpm", "-r", "typecheck"], ["npm", "test"]]);
    const untrusted = loadConfig({}, project, {}, { trusted: false });
    expect(untrusted.project.verify).toEqual([]);
    expect(untrusted.errors.join(" ")).toContain("untrusted workspace");
  });

  it("loads project.yaml readRoots only in trusted workspaces, defaulting to []", () => {
    const project = { "project.yaml": "version: 1\nreadRoots: [/srv/refs, /tmp/docs]" };
    const trusted = loadConfig({}, project, {}, { trusted: true });
    expect(trusted.errors).toEqual([]);
    expect(trusted.project.readRoots).toEqual(["/srv/refs", "/tmp/docs"]);
    const untrusted = loadConfig({}, project, {}, { trusted: false });
    expect(untrusted.project.readRoots).toEqual([]);
    expect(loadConfig({}, {}, {}, { trusted: true }).project.readRoots).toEqual([]);
  });

  it("surfaces a malformed project.yaml as a config error", () => {
    const c = loadConfig({}, { "project.yaml": "verify: not-a-list" }, {}, { trusted: true });
    expect(c.project.verify).toEqual([]);
    expect(c.errors.join(" ")).toContain("project.yaml");
    expect(isProjectFile("project.yaml")).toBe(true);
  });

  it("an agent-only role keeps working with no kind/secondary fields", () => {
    const c = loadConfig({ "roles.yaml": role("lead") }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.roles[0].kind).toBe("agent");
  });
});

describe("security (business policy) config", () => {
  const ch = (extra: string) => `version: 1\nitems:\n  - id: c\n    type: openai-compatible\n${extra}`;
  it("defaults on when absent; channels inherit", () => {
    const c = loadConfig({}, undefined, {}, { trusted: true });
    expect(c.settings.security).toEqual({ passwords: true, privacy: true });
    const l = loadConfig({ "channels.yaml": ch("") }, undefined, {}, { trusted: true });
    expect(l.errors).toEqual([]);
    expect(l.channels[0].security).toBeUndefined();
    expect(effectiveSecurity(l.settings.security, l.channels[0])).toEqual({ passwords: true, privacy: true });
  });
  it("global setting loads and a channel override wins per rule", () => {
    const c = loadConfig({ "settings.yaml": "version: 1\nsecurity:\n  privacy: false\n", "channels.yaml": ch("    security:\n      passwords: false\n") }, undefined, {}, { trusted: true });
    expect(c.settings.security).toEqual({ passwords: true, privacy: false });
    expect(effectiveSecurity(c.settings.security, c.channels[0])).toEqual({ passwords: false, privacy: false });
  });
  it("a later layer overrides one rule and keeps the other", () => {
    const c = loadConfig({ "settings.yaml": "version: 1\nsecurity:\n  privacy: false\n" }, { "settings.yaml": "version: 1\nsecurity:\n  passwords: false\n" }, {}, { trusted: true });
    expect(c.settings.security).toEqual({ passwords: false, privacy: false });
  });
  it("rejects a non-boolean value", () => {
    const c = loadConfig({ "settings.yaml": "version: 1\nsecurity:\n  privacy: maybe\n" }, undefined, {}, { trusted: true });
    expect(c.errors.join()).toMatch(/settings.yaml/);
  });
  it("rejects a bad channel override", () => {
    const c = loadConfig({ "channels.yaml": ch("    security:\n      passwords: 3\n") }, undefined, {}, { trusted: true });
    expect(c.errors.join()).toMatch(/channels.yaml/);
  });
});

describe("effort", () => {
  it("effortSchema accepts exactly low/medium/high/max", () => {
    expect(effortSchema.parse("low")).toBe("low");
    expect(effortSchema.parse("medium")).toBe("medium");
    expect(effortSchema.parse("high")).toBe("high");
    expect(effortSchema.parse("max")).toBe("max");
    expect(() => effortSchema.parse("xhigh")).toThrow();
    expect(() => effortSchema.parse("off")).toThrow();
  });

  it("roles carry an optional effort and agents default to medium", () => {
    const c = loadConfig(
      { "roles.yaml": role("r") + "    effort: high\n", "agents.yaml": 'version: 1\nitems:\n  - id: a1\n    channel: claude\n    model: sonnet\n' },
      undefined,
      {},
      { trusted: true },
    );
    expect(c.errors).toEqual([]);
    expect(c.roles[0].effort).toBe("high");
    expect(c.agents[0].effort).toBe("medium");
  });

  it("rejects a bad role effort value", () => {
    const c = loadConfig({ "roles.yaml": role("r") + "    effort: xhigh\n" }, undefined, {}, { trusted: true });
    expect(c.errors.join()).toMatch(/roles.yaml/);
  });
});

describe("escalation (loop-guard divert) settings", () => {
  it("is absent by default", () => {
    const c = loadConfig({}, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.settings.escalation).toBeUndefined();
  });

  it("round-trips onLoopGuard agent + effort through settings.yaml", () => {
    const yaml = "version: 1\nescalation:\n  onLoopGuard:\n    agent: strong\n    effort: max\n";
    const c = loadConfig({ "settings.yaml": yaml }, undefined, {}, { trusted: true });
    expect(c.errors).toEqual([]);
    expect(c.settings.escalation).toEqual({ onLoopGuard: { agent: "strong", effort: "max" } });
  });

  it("merges a project layer over the user layer", () => {
    const c = loadConfig(
      { "settings.yaml": "version: 1\nescalation:\n  onLoopGuard:\n    agent: a\n    effort: high\n" },
      { "settings.yaml": "version: 1\nescalation:\n  onLoopGuard:\n    agent: b\n" },
      {},
      { trusted: true },
    );
    expect(c.errors).toEqual([]);
    expect(c.settings.escalation).toEqual({ onLoopGuard: { agent: "b", effort: "high" } });
  });

  it("rejects a bad effort value", () => {
    const c = loadConfig({ "settings.yaml": "version: 1\nescalation:\n  onLoopGuard:\n    effort: xhigh\n" }, undefined, {}, { trusted: true });
    expect(c.errors.join()).toMatch(/settings.yaml/);
  });
});
