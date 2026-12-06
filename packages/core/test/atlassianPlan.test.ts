// M4: atlassian-plan — offline outcome eval (spec §5, M4 row).
// Connected: the lead reads the fixture issue, loads atlassian-plan (resolved from DEFAULT_SKILLS even
// when the user's roles.yaml omits it), and plan_write cites only fixture fields.
// Unconfigured + skipped: no plan is produced and no ticket content is invented.
import { describe, expect, it, vi } from "vitest";
import { streamOf, type Fetcher, type HostPort } from "@stewart/kernel";
import { DEFAULT_ROLES_YAML, DEFAULT_SKILLS, loadEffectiveConfig } from "@stewart/roles-skills";
import type { ConfigStore } from "@stewart/config";
import { Core } from "../src/core.js";

const SITE = "https://acme.atlassian.net";
const MYSELF = JSON.stringify({ accountId: "acc-1", displayName: "Conn User", emailAddress: "u@example.com" });
const ISSUE = {
  key: "BBO-99",
  fields: {
    summary: "Duplicate records",
    status: { name: "In Development", statusCategory: { key: "indeterminate" } },
    issuetype: { name: "Story" },
    assignee: { displayName: "Conn User" },
    reporter: { displayName: "Conn User" },
    description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Desc body" }] }] },
  },
};
const COMMENTS = { comments: [{ id: "1", author: { displayName: "Conn User" }, created: "2026-01-01T00:00:00.000+0200", body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "a comment" }] }] } }] };
const TRANSITIONS = { transitions: [] };
const ISSUE_URL = `${SITE}/rest/api/3/issue/BBO-99?fields=summary,description,status,issuetype,assignee,reporter,parent,labels`;

function memStore(layer: Record<string, string | undefined> = {}): ConfigStore {
  return { read: async () => ({ ...layer }), write: async (f, y) => { layer[f] = y; } };
}

function host(): HostPort {
  const map: Record<string, string> = {};
  return {
    secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    files: {
      read: async () => ({ content: "" }),
      edit: async () => ({ applied: true as const }),
      readBack: async () => "",
      exists: async () => false,
      list: async () => [],
      stat: async () => ({ size: 0 }),
      readBinary: async () => ({ base64: "", size: 0 }),
      writeBinary: async () => {},
      writeAtomic: async (p, c) => void (map[p] = c),
      appendLine: async () => {},
      readLines: async () => [],
      delete: async () => {},
    },
    proc: { run: () => { throw new Error("no proc"); } },
    diff: { preview: async () => {}, show: async () => {} },
    diag: { problems: async () => [] },
    workspace: { roots: async () => ["/p"], stateDir: async () => "/tmp/st", trusted: async () => true },
    log: () => {},
  };
}

const call = (id: string, name: string, args: Record<string, unknown>) =>
  JSON.stringify({ message: { tool_calls: [{ id, function: { name, arguments: args } }] }, done: false });
const text = (t: string) => JSON.stringify({ message: { content: t }, done: false });
const final = JSON.stringify({ done: true, prompt_eval_count: 1, eval_count: 1 });

function mkCore(modelLines: string[], routes: Record<string, string>, userLayer: Record<string, string | undefined> = {}) {
  const events: import("@stewart/protocol").RunEvent[] = [];
  let i = 0;
  const fetcher: Fetcher = async (url) => {
    const atlassian = routes[url];
    if (atlassian !== undefined) return { status: 200, headers: {}, body: streamOf([atlassian]) };
    const line = modelLines[Math.min(i++, modelLines.length - 1)];
    return { status: 200, headers: {}, body: streamOf([line]) };
  };
  const core = new Core({
    fetcher,
    defaults: {
      "channels.yaml": "version: 1\nitems:\n  - id: c1\n    type: ollama\n    baseUrl: http://oll\n    modelCaps:\n      m:\n        qualified: { agent: { passed: true, at: 1, version: 2, context: 32000 } }\n",
      "agents.yaml": "version: 1\nitems:\n  - id: a1\n    channel: c1\n    model: m\n",
    },
    userConfig: memStore(userLayer),
    projectConfig: async () => memStore(),
    emitEvent: (e) => events.push(e),
  });
  return { core, events };
}

async function finish(events: import("@stewart/protocol").RunEvent[], runId: string): Promise<void> {
  await vi.waitFor(() => expect(events.some((e) => e.kind === "run.finished" && e.runId === runId)).toBe(true));
}

const JIRA_ROUTES: Record<string, string> = {
  [`${SITE}/rest/api/3/myself`]: MYSELF,
  [ISSUE_URL]: JSON.stringify(ISSUE),
  [`${SITE}/rest/api/3/issue/BBO-99/comment?orderBy=-created&maxResults=10`]: JSON.stringify(COMMENTS),
  [`${SITE}/rest/api/3/issue/BBO-99/transitions`]: JSON.stringify(TRANSITIONS),
};

describe("atlassian-plan (offline outcome eval)", () => {
  it("the shipped skill exists and lead.skills includes it", () => {
    const skill = DEFAULT_SKILLS.find((s) => s.id === "atlassian-plan");
    expect(skill).toBeTruthy();
    expect(DEFAULT_ROLES_YAML).toContain("atlassian-plan");
  });

  it("connected: lead reads the fixture issue and plan_write cites only fixture fields", async () => {
    const model = [
      call("c1", "jira_issue", { key: "BBO-99" }),
      call("c2", "load_skill", { id: "atlassian-plan" }),
      call("c3", "plan_write", {
        goal: "Duplicate records (BBO-99)",
        milestones: [{ title: "Deduplicate the records", detail: "Status: In Development; reporter Conn User; comment: a comment", check: { command: ["pnpm", "test"] } }],
      }),
      final,
    ];
    const { core, events } = mkCore(model, JIRA_ROUTES, {
      // The user's roles.yaml omits atlassian-plan (pre-existing user): the default lead row is patched, not replaced.
      "roles.yaml": "version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    skills: [project-health]\n",
    });
    await core.attachProject("p", host());
    await core.dispatch("integrations.atlassian.connect", { projectId: "p", site: SITE, email: "u@example.com", token: "tok-1" });
    const res = (await core.dispatch("chat.send", { projectId: "p", text: "plan BBO-99" })) as { runId: string };
    // plan_write (awaitsUser) blocks the run: the approval prompt is up before run.finished
    const q = await vi.waitFor(() => {
      const found = events.find((e) => e.kind === "ask_user" && (e as { question: string }).question.includes("Approve this plan"));
      if (!found) throw new Error("no approval prompt yet");
      return found as Extract<import("@stewart/protocol").RunEvent, { kind: "ask_user" }>;
    });
    const question = q.question;
    expect(question).toContain("Duplicate records");
    expect(question).toContain("Conn User");
    expect(question).toContain("a comment");
    // nothing invented: no field the fixture does not carry
    expect(question).not.toMatch(/labels|parent/i);

    // the fixture read actually executed: jira_issue and load_skill both succeeded
    const requests = events.filter((e) => e.kind === "tool.request") as Extract<import("@stewart/protocol").RunEvent, { kind: "tool.request" }>[];
    const byCall = new Map((requests as { callId: string; tool: string }[]).map((r) => [r.callId, r.tool]));
    const outcomes = events.filter((e) => e.kind === "tool.outcome") as Extract<import("@stewart/protocol").RunEvent, { kind: "tool.outcome" }>[];
    const ran = outcomes.filter((o) => o.ok).map((o) => byCall.get(o.callId)).filter(Boolean);
    expect(ran).toContain("jira_issue");
    expect(ran).toContain("load_skill");

    // answer Approve → plan.approved with the milestone count, then the run finishes
    await core.dispatch("chat.answer", { projectId: "p", questionId: q.questionId, answer: "Approve" });
    await vi.waitFor(() => expect(events.some((e) => e.kind === "plan.approved")).toBe(true));
    await finish(events, res.runId);

    // the user's roles.yaml omits atlassian-plan, yet load_skill resolved it from DEFAULT_SKILLS
    const cfg = loadEffectiveConfig({ "roles.yaml": "version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    skills: [project-health]\n" }, {}, {}, { trusted: true });
    expect(cfg.skills.map((s) => s.id)).toContain("atlassian-plan");
  });

  it("unconfigured + skipped: no plan is produced and no ticket content is invented", async () => {
    const model = [
      call("c1", "atlassian_connect", { reason: "plan BBO-99" }),
      text("I could not read BBO-99, so there is no plan. Please share the ticket details if you want one."),
      final,
    ];
    const { core, events } = mkCore(model, { [`${SITE}/rest/api/3/myself`]: MYSELF }, {
      // "unconfigured" = no Atlassian site connected; the lead role itself is enabled.
      "roles.yaml": "version: 1\nitems:\n  - id: lead\n    enabled: true\n    agent: a1\n    skills: [project-health]\n",
    });
    await core.attachProject("p", host());
    const res = (await core.dispatch("chat.send", { projectId: "p", text: "plan BBO-99" })) as { runId: string };
    // the user skips the connect prompt
    const connect = await vi.waitFor(() => {
      const found = events.find((e) => e.kind === "ask_user" && (e as { question: string }).question.toLowerCase().includes("atlassian"));
      if (!found) throw new Error("no connect prompt yet");
      return found as Extract<import("@stewart/protocol").RunEvent, { kind: "ask_user" }>;
    });
    await core.dispatch("chat.answer", { projectId: "p", questionId: connect.questionId, answer: "Skip" });
    await finish(events, res.runId);

    expect(events.some((e) => e.kind === "plan.approved")).toBe(false);
    // the reply carries no invented ticket content
    const out = events.filter((e) => e.kind === "text_delta").map((e) => (e as { text: string }).text).join("");
    expect(out).not.toContain("Duplicate records");
    expect(out).not.toContain("In Development");
  });
});
