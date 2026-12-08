import { describe, expect, it } from "vitest";
import type { RunEvent } from "@stewart/protocol";
import { applyMilestone, finishedItems, mergeMilestones, planSettled, settlePlanIfFinished, settledPlan } from "../src/runFinished.js";
import type { ChatItem, PlanState } from "../src/stateTypes.js";

type Finished = Extract<RunEvent, { kind: "run.finished" }>;

function ev(p: Partial<Finished> & { status: Finished["status"] }): Finished {
  return { kind: "run.finished", runId: "r1", ...p };
}

function assistant(id = "r1", text = "", streaming = true): ChatItem {
  return { id, role: "assistant", text, streaming, activity: [] };
}

function seq() {
  let n = 0;
  const next = () => n++;
  return { next, calls: () => n };
}

describe("finishedItems", () => {
  it("marks the run item finished on done without outcome", () => {
    const s = seq();
    const items = finishedItems([assistant()], ev({ status: "done" }), s.next);
    expect(items.length).toBe(1);
    expect(items[0].streaming).toBe(false);
    expect(items[0].filesChanged).toBeUndefined();
    expect(s.calls()).toBe(0);
  });

  it("sets filesChanged and appends the outcome line on done with changed files", () => {
    const s = seq();
    const items = finishedItems(
      [assistant()],
      ev({ status: "done", outcome: { changed: ["a.ts", "b.ts"], verified: "none", baseline: "base-1" } }),
      s.next,
    );
    expect(items[0].filesChanged).toEqual(["a.ts", "b.ts"]);
    expect(items[0].filesBaseline).toBe("base-1");
    expect(items.length).toBe(2);
    expect(items[1].role).toBe("system");
    expect(items[1].id).toBe("sys0");
    expect(items[1].text).toBe("Changed 2 files, not verified");
    expect(items[1].revertTurn).toBeUndefined();
    expect(s.calls()).toBe(1);
  });

  it("appends a system item with the error when the last item is not the run item", () => {
    const s = seq();
    const items = finishedItems([assistant("other", "hi", false)], ev({ status: "failed", error: "boom" }), s.next);
    expect(items.length).toBe(2);
    expect(items[1].role).toBe("system");
    expect(items[1].text).toBe("boom");
    expect(s.calls()).toBe(1);
  });

  it("appends a system item with the status when there is no error", () => {
    const s = seq();
    const items = finishedItems([], ev({ status: "cancelled" }), s.next);
    expect(items.length).toBe(1);
    expect(items[0].role).toBe("system");
    expect(items[0].text).toBe("cancelled");
    expect(s.calls()).toBe(1);
  });

  it("fills the run item's empty text with the error", () => {
    const s = seq();
    const items = finishedItems([assistant("r1", "")], ev({ status: "failed", error: "oops" }), s.next);
    expect(items.length).toBe(1);
    expect(items[0].text).toBe("oops");
    expect(items[0].streaming).toBe(false);
    expect(s.calls()).toBe(0);
  });

  it("keeps the run item's existing text on failure", () => {
    const s = seq();
    const items = finishedItems([assistant("r1", "partial")], ev({ status: "failed", error: "oops" }), s.next);
    expect(items[0].text).toBe("partial");
    expect(s.calls()).toBe(0);
  });

  it("appends the outcome item with revertTurn only on failed", () => {
    const failed = finishedItems(
      [assistant()],
      ev({ status: "failed", error: "x", outcome: { changed: ["f.ts"], verified: "files" } }),
      seq().next,
    );
    const outcome = failed[failed.length - 1];
    expect(outcome.revertTurn).toBe(true);
    expect(outcome.text).toBe("Changed 1 file; required files present");

    const done = finishedItems(
      [assistant()],
      ev({ status: "done", outcome: { changed: ["f.ts"], verified: "command", command: "npm test" } }),
      seq().next,
    );
    expect(done[done.length - 1].revertTurn).toBeUndefined();
    expect(done[done.length - 1].text).toBe("Changed 1 file; verified: npm test");
  });

  it("calls nextSeq for the failure item before the outcome item", () => {
    const s = seq();
    const items = finishedItems(
      [],
      ev({ status: "failed", error: "e", outcome: { changed: [], verified: "none" } }),
      s.next,
    );
    expect(items[0].id).toBe("sys0");
    expect(items[1].id).toBe("sys1");
    expect(items[1].text).toBe("No files changed");
    expect(s.calls()).toBe(2);
  });
});

const ms = (id: string, status: PlanState["milestones"][number]["status"]) => ({ id, title: id, status });

describe("plan settle helpers (P2)", () => {
  it("planSettled: only true when every milestone is done or failed", () => {
    expect(planSettled({ active: false, milestones: [ms("a", "done"), ms("b", "failed")] })).toBe(true);
    expect(planSettled({ active: true, milestones: [ms("a", "done"), ms("b", "running")] })).toBe(false);
    expect(planSettled({ active: false, milestones: [] })).toBe(false);
  });

  it("applyMilestone: keeps the plan active on failed or while milestones remain non-done", () => {
    const plan: PlanState = { active: true, milestones: [ms("m1", "running"), ms("m2", "running")] };
    expect(applyMilestone(plan, "m1", "failed")).toEqual({
      active: true,
      milestones: [ms("m1", "failed"), ms("m2", "running")],
    });
    expect(applyMilestone(plan, "m1", "done")).toEqual({
      active: true,
      milestones: [ms("m1", "done"), ms("m2", "running")],
    });
    const settled = applyMilestone({ ...plan, milestones: [ms("m1", "done"), ms("m2", "running")] }, "m2", "done");
    expect(settled.active).toBe(false);
  });

  it("settledPlan: active=false, running milestones treated as failed", () => {
    const p = settledPlan({ active: true, milestones: [ms("m1", "done"), ms("m2", "running")] });
    expect(p.active).toBe(false);
    expect(p.milestones.map((m) => m.status)).toEqual(["done", "failed"]);
  });

  it("settlePlanIfFinished: archives a live plan only when the run is done and all milestones settled", () => {
    const s = seq();
    const plan: PlanState = { active: true, milestones: [ms("m1", "done"), ms("m2", "done")] };
    const items = settlePlanIfFinished([assistant()], ev({ status: "done" }), plan, s.next);
    expect(items.length).toBe(2);
    expect(items[1].plan?.active).toBe(false);
    expect(items[1].id).toBe("plan0");
    expect(s.calls()).toBe(1);

    // Same plan but the run failed: untouched.
    const s2 = seq();
    const items2 = settlePlanIfFinished([assistant()], ev({ status: "failed" }), plan, s2.next);
    expect(items2).toEqual([assistant()]);
    expect(s2.calls()).toBe(0);

    // Pending milestone (resumable): untouched.
    const s3 = seq();
    const items3 = settlePlanIfFinished(
      [assistant()],
      ev({ status: "done" }),
      { active: true, milestones: [ms("m1", "done"), ms("m2", "pending")] },
      s3.next,
    );
    expect(items3).toEqual([assistant()]);
    expect(s3.calls()).toBe(0);

    // No live plan: untouched.
    const items4 = settlePlanIfFinished([assistant()], ev({ status: "done" }), undefined, () => 0);
    expect(items4).toEqual([assistant()]);
  });

  it("mergeMilestones: first-seen order, last write wins per id (one plan spanning cards)", () => {
    const a: PlanState = { goal: "g", active: true, milestones: [ms("M1", "done"), ms("M2", "running")] };
    const b: PlanState = { goal: "g", active: true, milestones: [ms("M2", "failed"), ms("M3", "done")] };
    const merged = mergeMilestones([a, b]);
    expect(merged.milestones.map((m) => [m.id, m.status])).toEqual([
      ["M1", "done"],
      ["M2", "failed"],
      ["M3", "done"],
    ]);
    expect(merged.goal).toBe("g");
    expect(merged.active).toBe(false);
  });
});
