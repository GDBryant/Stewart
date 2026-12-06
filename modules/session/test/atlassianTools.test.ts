// M3: SessionDeps.atlassian wiring — the lead's host tools gain the Atlassian tools (and only for the lead).
import { describe, expect, it } from "vitest";
import type { Tool } from "@stewart/tools";
import { scriptedEngine, harness } from "./harness.js";

const connectTool: Tool = {
  spec: { name: "atlassian_connect", description: "d", parameters: { type: "object", properties: {}, additionalProperties: false } },
  requiresApproval: false,
  execute: async () => "ok",
};
const issueTool: Tool = {
  spec: { name: "jira_issue", description: "d", parameters: { type: "object", properties: {}, additionalProperties: false } },
  requiresApproval: false,
  execute: async () => "ok",
};
const searchTool: Tool = {
  spec: { name: "jira_search", description: "d", parameters: { type: "object", properties: {}, additionalProperties: false } },
  requiresApproval: false,
  execute: async () => "ok",
};

describe("SessionDeps.atlassian", () => {
  it("registers the Atlassian tools on the lead's host tools and passes the run context", async () => {
    const seen: string[] = [];
    const engine = scriptedEngine([
      async function* (turn) {
        seen.push(...(turn.hostTools?.tools.map((t) => t.spec.name) ?? []));
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
    ]);
    const calls: { sessionId: string; runId: string; roleId: string }[] = [];
    const h = harness({
      engine,
      atlassian: (ctx) => {
        calls.push(ctx);
        return [connectTool, issueTool, searchTool];
      },
    });
    const res = await h.svc.send({ text: "hi" });
    await h.waitFor("run.finished");
    expect(seen).toContain("jira_issue");
    expect(seen).toContain("jira_search");
    expect(seen).toContain("atlassian_connect");
    expect(calls).toHaveLength(1);
    expect(calls[0].sessionId).toBe(res.sessionId);
    expect(calls[0].runId).toBe(res.runId);
    expect(calls[0].roleId).toBe("lead");
  });

  it("adds nothing when the atlassian dep is absent", async () => {
    const seen: string[] = [];
    const engine = scriptedEngine([
      async function* (turn) {
        seen.push(...(turn.hostTools?.tools.map((t) => t.spec.name) ?? []));
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
    ]);
    const h = harness({ engine });
    const res = await h.svc.send({ text: "hi" });
    await h.waitFor("run.finished");
    expect(res).toHaveProperty("sessionId");
    expect(seen).not.toContain("jira_issue");
    expect(seen).not.toContain("atlassian_connect");
  });
});
