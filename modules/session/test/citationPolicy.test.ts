import { describe, expect, it } from "vitest";
import type { EngineEvent, EngineTurn } from "@stewart/engines";
import { harness, makeConfig, scriptedEngine, type Harness } from "./harness.js";

const reviewer = { id: "reviewer", enabled: true, prompt: "You review.", skills: ["code-health"], tools: ["ReadFile"], writePaths: [], turnBudget: 5 };

async function* readOnce(id: string): AsyncGenerator<EngineEvent, void> {
  yield { kind: "tool.request", callId: id, tool: "ReadFile", args: { path: "src/a.ts" }, category: "READ" };
  yield { kind: "tool.outcome", callId: id, ok: true, summary: "ok" };
}

function leadStep(args: Record<string, unknown> = { role: "reviewer", task: "review the change" }) {
  return async function* (turn: EngineTurn): AsyncGenerator<EngineEvent, void> {
    await turn.tools.find("delegate")!.execute(args, null, turn.signal);
    turn.transcript.push({ role: "assistant", content: "done" });
    yield { kind: "finished", reason: "stop" };
  };
}

function leadTwoChildren() {
  return async function* (turn: EngineTurn): AsyncGenerator<EngineEvent, void> {
    const delegate = turn.tools.find("delegate")!;
    await delegate.execute({ role: "reviewer", task: "check zod" }, null, turn.signal);
    await delegate.execute({ role: "reviewer", task: "check lodash" }, null, turn.signal);
    turn.transcript.push({ role: "assistant", content: "done" });
    yield { kind: "finished", reason: "stop" };
  };
}

function twoAgentConfig() {
  const chainReviewer = { ...reviewer, agent: "a1", secondary: "a2" };
  const base = makeConfig();
  return {
    ...base,
    agents: [
      { id: "a1", channel: "c", model: "m", effort: "medium" as const },
      { id: "a2", channel: "c", model: "m", effort: "medium" as const },
    ],
    roles: [base.roles[0], chainReviewer as typeof base.roles[0]],
  };
}

function childSays(text: string, readId: string, inspect?: (turn: EngineTurn) => void) {
  return async function* (turn: EngineTurn): AsyncGenerator<EngineEvent, void> {
    inspect?.(turn);
    yield* readOnce(readId);
    turn.transcript.push({ role: "assistant", content: text });
    yield { kind: "finished", reason: "stop" };
  };
}

function citationHarness(engineSteps: ((turn: EngineTurn) => AsyncGenerator<EngineEvent, void>)[], files: Record<string, string>, reviewerRole: object = reviewer): Harness {
  const base = makeConfig();
  return harness({
    files,
    engine: scriptedEngine(engineSteps),
    config: { ...base, roles: [base.roles[0], reviewerRole as typeof base.roles[0]] },
  });
}

describe("citation policy session integration", () => {
  it("repairs a missing citation once with project-root guidance", async () => {
    let repairPrompt = "";
    const initial = childSays("src/nope.ts looks relevant", "r1");
    const repair = childSays("src/a.ts looks relevant", "r2", (turn) => {
      repairPrompt = [...turn.transcript].reverse().find((m) => m.role === "user")?.content ?? "";
    });
    const h = citationHarness([leadStep(), initial, repair], { "src/a.ts": "x" });
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.filter((e) => e.kind === "task.repair")).toHaveLength(1);
    expect(h.events.find((e) => e.kind === "task.repair")).toMatchObject({ reason: "citations" });
    expect(repairPrompt).toContain("failed the citation check");
    expect(repairPrompt).toContain("missing citation: src/nope.ts");
    expect(repairPrompt).toContain("project-root=/p — cite files as paths relative to this root");
  });

  it("carries the citation hint into the escalation handover", async () => {
    const config = twoAgentConfig();
    let handover = "";
    const initial = childSays("src/nope.ts looks relevant", "r1");
    const repair = childSays("src/nope.ts still looks relevant", "r2");
    const second = childSays("src/a.ts looks relevant", "r3", (turn) => {
      handover = turn.transcript.find((m) => m.role === "user" && m.content.startsWith("Handover"))?.content ?? "";
    });
    const h = harness({ files: { "src/a.ts": "x" }, engine: scriptedEngine([leadStep(), initial, repair, second]), config });
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.some((e) => e.kind === "run.escalated")).toBe(true);
    expect(handover).toContain("Handover");
    expect(handover).toContain("missing citation: src/nope.ts");
    expect(handover).toContain("project-root=/p — cite files as paths relative to this root");
  });

  it("repairs a citation failure in a health child once", async () => {
    const report = { files: [{ path: "src/a.ts", loc: 1, score: 9, band: "Yellow" }], findings: [], notChecked: [], checks: [] };
    const json = `\`\`\`json\n${JSON.stringify(report)}\n\`\`\``;
    const initial = childSays(`src/nope.ts looks relevant\n${json}`, "r1");
    const repair = childSays(`src/a.ts looks relevant\n${json}`, "r2");
    const h = citationHarness([leadStep({ role: "reviewer", task: "health src/a.ts", report: "health", scope: ["src/a.ts"] }), initial, repair], { "src/a.ts": "x" });
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.filter((e) => e.kind === "task.repair")).toHaveLength(1);
  });

  it("does not repair or hint a handover for a no-read failure", async () => {
    let handover = "";
    const initial = async function* (turn: EngineTurn): AsyncGenerator<EngineEvent, void> {
      turn.transcript.push({ role: "assistant", content: "src/a.ts looks relevant" });
      yield { kind: "finished", reason: "stop" };
    };
    const second = childSays("src/a.ts looks relevant", "r2", (turn) => {
      handover = turn.transcript.find((m) => m.role === "user" && m.content.startsWith("Handover"))?.content ?? "";
    });
    const h = harness({ files: { "src/a.ts": "x" }, engine: scriptedEngine([leadStep(), initial, second]), config: twoAgentConfig() });
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.some((e) => e.kind === "task.repair")).toBe(false);
    expect(handover).toContain("Handover");
    expect(handover).not.toContain("project-root=");
  });

  it("drops a stale citation hint when the repair ends at the turn limit", async () => {
    let handover = "";
    const initial = childSays("src/nope.ts looks relevant", "r1");
    const limitedRepair = async function* (): AsyncGenerator<EngineEvent, void> {
      yield { kind: "finished", reason: "turn_limit" };
    };
    const second = childSays("src/a.ts looks relevant", "r2", (turn) => {
      handover = turn.transcript.find((m) => m.role === "user" && m.content.startsWith("Handover"))?.content ?? "";
    });
    const h = harness({ files: { "src/a.ts": "x" }, engine: scriptedEngine([leadStep(), initial, limitedRepair, second]), config: twoAgentConfig() });
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(handover).toContain("Handover");
    expect(handover).not.toContain("project-root=");
  });

  it("gates external citations once per task and reuses the approval after repair", async () => {
    const initial = childSays("zod/lib/x.js and src/nope.ts look relevant", "r1");
    const repair = childSays("zod/lib/x.js and src/a.ts look relevant", "r2");
    const h = citationHarness([leadStep(), initial, repair], {
      "src/a.ts": "x",
      "node_modules/zod/lib/x.js": "x",
    });
    await h.svc.send({ text: "go" });
    const approval = (await h.waitFor("approval.request", 5000)) as { approvalId: string; tool: string; category: string; args: { path: string; cited: string } };
    expect(approval).toMatchObject({ tool: "external_citation", category: "EXTERNAL_CITES", args: { path: "/p/node_modules/zod/lib/x.js", cited: "zod/lib/x.js" } });
    expect(h.interaction.resolveApproval(approval.approvalId, "once")).toBe(true);
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.filter((e) => e.kind === "approval.request" && (e as { tool?: string }).tool === "external_citation")).toHaveLength(1);
    expect(h.events.filter((e) => e.kind === "task.repair")).toHaveLength(1);
  });

  it("reuses a chat grant for another child's external citation", async () => {
    const first = childSays("zod/lib/x.js looks relevant", "r1");
    const second = childSays("lodash/lib/y.js looks relevant", "r2");
    const h = citationHarness([leadTwoChildren(), first, second], {
      "src/a.ts": "x",
      "node_modules/zod/lib/x.js": "x",
      "node_modules/lodash/lib/y.js": "x",
    });
    await h.svc.send({ text: "go" });
    const approval = (await h.waitFor("approval.request", 5000)) as { approvalId: string };
    expect(h.interaction.resolveApproval(approval.approvalId, "chat")).toBe(true);
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.filter((e) => e.kind === "approval.request" && (e as { tool?: string }).tool === "external_citation")).toHaveLength(1);
  });

  it("does not prompt for an external citation when bypass is on", async () => {
    const initial = childSays("zod/lib/x.js looks relevant", "r1");
    const h = citationHarness([leadStep(), initial], {
      "src/a.ts": "x",
      "node_modules/zod/lib/x.js": "x",
    });
    h.permissions.setBypass(true);
    await h.svc.send({ text: "go" });
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.some((e) => e.kind === "approval.request" && (e as { tool?: string }).tool === "external_citation")).toBe(false);
  });

  it("does not repair a denied external citation", async () => {
    const initial = childSays("zod/lib/x.js looks relevant", "r1");
    const h = citationHarness([leadStep(), initial], {
      "src/a.ts": "x",
      "node_modules/zod/lib/x.js": "x",
    });
    await h.svc.send({ text: "go" });
    const approval = (await h.waitFor("approval.request", 5000)) as { approvalId: string };
    expect(h.interaction.resolveApproval(approval.approvalId, "deny")).toBe(true);
    expect(await h.waitFor("run.finished", 5000)).toMatchObject({ status: "done" });
    expect(h.events.some((e) => e.kind === "task.repair")).toBe(false);
    const failed = h.events.find((e) => e.kind === "check.result" && (e as { passed?: boolean }).passed === false) as { evidence?: string } | undefined;
    expect(failed?.evidence).toContain("external citation denied: zod/lib/x.js");
  });
});
