// M6: D21 conversation grants — external writes (category ATLASSIAN:<KEY>, external group ATLASSIAN)
// through the real session gate: bypass excluded, "chat" per-issue, "always" conversation-scoped.
import { describe, expect, it } from "vitest";
import { Grants, Permissions } from "@stewart/permissions";
import type { Tool } from "@stewart/tools";
import { scriptedEngine, harness, type Harness } from "./harness.js";

const extPreview = (key: string) => ({ kind: "other", category: `ATLASSIAN:${key}`, external: { group: "ATLASSIAN" } }) as const;
const extCall = (key: string) => ({ id: `c-${key}`, name: "jira_comment", arguments: { key, body: "hi" } });

function commentTool(): Tool {
  return {
    spec: { name: "jira_comment", description: "d", parameters: { type: "object", properties: {}, additionalProperties: false } },
    requiresApproval: true,
    category: "ATLASSIAN",
    preview: async (args) => extPreview(String(args.key ?? "")),
    execute: async () => "Comment added.",
  };
}

// Arm a waiter BEFORE the approve call that emits the event (h.waitFor snapshots events.length at call time).
function arm(h: Harness): () => Promise<string> {
  const p = h.waitFor("approval.request");
  return () => p.then((ev) => (ev as { approvalId: string }).approvalId);
}

async function approveResolved(
  h: Harness,
  turn: { approve: (c: { id: string; name: string; arguments: Record<string, unknown> }, p: { kind: "other"; category: string; external: { group: string } }, m?: { roleId?: string }) => Promise<{ kind: string }> },
  key: string,
  value: "once" | "chat" | "always" | "deny",
): Promise<{ kind: string }> {
  const getId = arm(h);
  const pending = turn.approve(extCall(key), extPreview(key));
  h.interaction.resolveApproval(await getId(), value);
  return pending;
}

describe("D21 conversation grants through the session gate", () => {
  it("approval gate is invoked for an external preview; deny blocks execution", async () => {
    const engine = scriptedEngine([
      async function* (turn) {
        const d = await approveResolved(h, turn, "PROJ-1", "deny");
        expect(d.kind).toBe("rejected");
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
    ]);
    const h = harness({ engine, atlassian: () => [commentTool()] });
    await h.svc.send({ text: "go" });
    await h.waitFor("run.finished");
  });

  it("bypass on still asks for an external preview (D21)", async () => {
    const engine = scriptedEngine([
      async function* (turn) {
        const d = await approveResolved(h, turn, "PROJ-1", "once");
        expect(d.kind).toBe("approved");
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
    ]);
    const h = harness({ engine, atlassian: () => [commentTool()] });
    h.permissions.setBypass(true);
    await h.svc.send({ text: "go" });
    await h.waitFor("run.finished");
  });

  it("chat grant covers a later write to the same issue, still asks for another issue", async () => {
    const results: string[] = [];
    const engine = scriptedEngine([
      async function* (turn) {
        results.push((await approveResolved(h, turn, "PROJ-1", "chat")).kind);
        // same issue: the run grant covers it, no prompt
        results.push((await turn.approve(extCall("PROJ-1"), extPreview("PROJ-1"))).kind);
        // another issue: still asks
        results.push((await approveResolved(h, turn, "PROJ-2", "once")).kind);
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
    ]);
    const h = harness({ engine, atlassian: () => [commentTool()] });
    await h.svc.send({ text: "go" });
    await h.waitFor("run.finished");
    expect(results).toEqual(["approved", "approved", "approved"]);
  });

  it("always covers another issue for the rest of the conversation; a second conversation and bypass-toggled turns still ask", async () => {
    const asks: number[] = [];
    const engine = scriptedEngine([
      async function* (turn) {
        // turn 1, conversation A: always on PROJ-1; PROJ-2 in the same conversation is then granted
        asks.push(1);
        expect((await approveResolved(h, turn, "PROJ-1", "always")).kind).toBe("approved");
        expect((await turn.approve(extCall("PROJ-2"), extPreview("PROJ-2"))).kind).toBe("approved");
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
      async function* (turn) {
        // turn 2, conversation B (fresh conversation grants): asks again
        asks.push(2);
        expect((await approveResolved(h, turn, "PROJ-1", "once")).kind).toBe("approved");
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
      async function* (turn) {
        // turn 3, conversation B again, bypass toggled on: still asks (bypass excluded, and B got only "once")
        asks.push(3);
        expect((await approveResolved(h, turn, "PROJ-2", "once")).kind).toBe("approved");
        turn.transcript.push({ role: "assistant", content: "done" });
        yield { kind: "finished", reason: "stop" };
      },
    ]);
    const h = harness({ engine, atlassian: () => [commentTool()] });
    const a = await h.svc.send({ text: "go" });
    await h.waitFor("run.finished");
    const b = await h.svc.send({ text: "go b" });
    await h.waitFor("run.finished");
    h.permissions.setBypass(true);
    await h.svc.send({ sessionId: b.sessionId, text: "go b again" });
    await h.waitFor("run.finished");
    expect(b.sessionId).not.toBe(a.sessionId);
    expect(asks).toEqual([1, 2, 3]); // exactly the three prompted calls; the rest were grant-covered
  });

  it("child gates (no conversation grant set): always degrades to a run grant, still asks for another issue", async () => {
    const asks: string[] = [];
    const perm = new Permissions({ ask: async () => { asks.push("asked"); return { kind: "answered", value: "always" }; } } as never);
    const run = new Grants();
    const gate = perm.gate("r1", new AbortController().signal, run);
    expect((await gate(extCall("PROJ-1"), extPreview("PROJ-1"))).kind).toBe("approved");
    expect(asks).toHaveLength(1);
    // same issue in the run: the chat-degraded grant covers it (no new ask)
    expect((await gate(extCall("PROJ-1"), extPreview("PROJ-1"))).kind).toBe("approved");
    expect(asks).toHaveLength(1);
    // another issue: asks again
    const next = gate(extCall("PROJ-2"), extPreview("PROJ-2"));
    expect((await next).kind).toBe("approved");
    expect(asks).toHaveLength(2);
  });
});
