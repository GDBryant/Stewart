import { describe, expect, it } from "vitest";
import { MockBridge, type Inbound } from "../src/bridge.js";
import { Store } from "../src/state.js";

function store(): [Store, MockBridge] {
  const b = new MockBridge();
  return [new Store(b), b];
}

const ev = (e: unknown) => ({ type: "event", ev: e }) as Inbound;
const started = (runId = "r1") => ({ kind: "run.started", runId, title: "t" });
const msStarted = (id: string) => ({ kind: "milestone.started", runId: "r1", milestoneId: id, title: id });
const msDone = (id: string) => ({ kind: "milestone.done", runId: "r1", milestoneId: id });
const msFailed = (id: string) => ({ kind: "milestone.failed", runId: "r1", milestoneId: id, error: "boom" });
const runFinished = (status: "done" | "failed" | "cancelled") => ({ kind: "run.finished", runId: "r1", status });

const cards = (s: Store) => s.state.items.filter((i) => i.plan !== undefined);

describe("plan settled events (P1 webview handlers)", () => {
  it("archives the live card on plan.completed with all milestones done", () => {
    const [s, b] = store();
    b.inbound(ev(started()));
    b.inbound(ev({ kind: "plan.approved", runId: "r1", milestoneCount: 2 }));
    b.inbound(ev(msStarted("M1")));
    b.inbound(ev(msDone("M1")));
    b.inbound(ev(msStarted("M2")));
    expect(s.state.plan?.active).toBe(true);
    expect(cards(s)).toHaveLength(0);
    b.inbound(ev({ kind: "plan.completed", runId: "r1" }));
    expect(s.state.plan).toBeUndefined();
    const card = cards(s);
    expect(card).toHaveLength(1);
    expect(card[0].plan?.active).toBe(false);
    // The not-yet-terminal M2 is settled to failed by settledPlan (a done run implies it finished).
    expect(card[0].plan?.milestones.map((m) => m.status)).toEqual(["done", "failed"]);
  });

  it("regression: M1 done, M2 failed, a late milestone.failed still lands in the card (the stuck-card repro)", () => {
    const [s, b] = store();
    b.inbound(ev(started()));
    b.inbound(ev({ kind: "plan.approved", runId: "r1", milestoneCount: 2 }));
    b.inbound(ev(msStarted("M1")));
    b.inbound(ev(msDone("M1")));
    b.inbound(ev(msStarted("M2")));
    b.inbound(ev(msFailed("M2")));
    // applyMilestone keeps the plan active on failure: the live card is still mounted.
    expect(s.state.plan?.active).toBe(true);
    b.inbound(ev({ kind: "plan.failed", runId: "r1", error: "boom" }));
    expect(s.state.plan).toBeUndefined();
    const card = cards(s);
    expect(card).toHaveLength(1);
    expect(card[0].plan?.active).toBe(false);
    expect(card[0].plan?.milestones.map((m) => m.status)).toEqual(["done", "failed"]);
    // A replayed/duplicate plan.failed is a no-op: no second card.
    b.inbound(ev({ kind: "plan.failed", runId: "r1", error: "boom" }));
    expect(cards(s)).toHaveLength(1);
  });

  it("plan.failed archives even though the run ends failed (the run.finished net only fires on done runs)", () => {
    const [s, b] = store();
    b.inbound(ev(started()));
    b.inbound(ev({ kind: "plan.approved", runId: "r1", milestoneCount: 1 }));
    b.inbound(ev(msStarted("M1")));
    b.inbound(ev(msFailed("M1")));
    b.inbound(ev({ kind: "plan.failed", runId: "r1", error: "boom" }));
    b.inbound(ev(runFinished("failed")));
    expect(s.state.plan).toBeUndefined();
    expect(cards(s)).toHaveLength(1);
    expect(cards(s)[0].plan?.active).toBe(false);
  });

  it("a settled event with no live card and no transcript card is a no-op", () => {
    const [s, b] = store();
    b.inbound(ev(started()));
    const before = s.state.items;
    b.inbound(ev({ kind: "plan.completed", runId: "r1" }));
    expect(s.state.items).toEqual(before);
    expect(s.state.plan).toBeUndefined();
  });

  it("the run.finished net archives the live card and a late plan.completed is not a duplicate", () => {
    const [s, b] = store();
    b.inbound(ev(started()));
    b.inbound(ev({ kind: "plan.approved", runId: "r1", milestoneCount: 2 }));
    b.inbound(ev(msStarted("M1")));
    b.inbound(ev(msDone("M1")));
    b.inbound(ev(msStarted("M2")));
    b.inbound(ev(msDone("M2")));
    // Milestone events only update the live card; the card settles on the run finishing.
    expect(s.state.plan?.active).toBe(true);
    b.inbound(ev(runFinished("done")));
    expect(s.state.plan).toBeUndefined();
    expect(cards(s)).toHaveLength(1);
    expect(cards(s)[0].plan?.active).toBe(false);
    // A plan.completed arriving after the net already archived: no duplicate card.
    b.inbound(ev({ kind: "plan.completed", runId: "r1" }));
    expect(cards(s)).toHaveLength(1);
    expect(s.state.plan).toBeUndefined();
  });

  it("a live card with a still-running milestone is not archived by the run.finished net", () => {
    const [s, b] = store();
    b.inbound(ev(started()));
    b.inbound(ev({ kind: "plan.approved", runId: "r1", milestoneCount: 2 }));
    b.inbound(ev(msStarted("M1")));
    b.inbound(ev(msDone("M1")));
    b.inbound(ev(msStarted("M2")));
    b.inbound(ev(runFinished("done")));
    // M2 never received a terminal event: the net (planSettled) must not archive it — Resume stays.
    expect(s.state.plan?.active).toBe(true);
    expect(cards(s)).toHaveLength(0);
  });
});

describe("history reload of a settled plan (P3)", () => {
  const history = (plan: { status: string; milestones: { id: string; title: string; status: string }[] }) =>
    ({ type: "history.messages", sessionId: "s1", messages: [{ role: "user", content: "hi" }], plan }) as Inbound;

  it("paused + all-terminal milestones loads as a transcript card, not a live card", () => {
    const [s, b] = store();
    b.inbound(history({ status: "paused", milestones: [{ id: "M1", title: "a", status: "done" }, { id: "M2", title: "b", status: "failed" }] }));
    expect(s.state.plan).toBeUndefined();
    expect(cards(s)).toHaveLength(1);
    expect(cards(s)[0].plan?.active).toBe(false);
    expect(cards(s)[0].plan?.milestones.map((m) => m.status)).toEqual(["done", "failed"]);
  });

  it("paused + a pending milestone stays a live resumable card", () => {
    const [s, b] = store();
    b.inbound(history({ status: "paused", milestones: [{ id: "M1", title: "a", status: "done" }, { id: "M2", title: "b", status: "pending" }] }));
    expect(s.state.plan?.active).toBe(true);
    expect(cards(s)).toHaveLength(0);
  });

  it("done status still loads as a transcript card", () => {
    const [s, b] = store();
    b.inbound(history({ status: "done", milestones: [{ id: "M1", title: "a", status: "done" }] }));
    expect(s.state.plan).toBeUndefined();
    expect(cards(s)).toHaveLength(1);
  });

  it("paused with zero milestones does not mount an empty live card", () => {
    const [s, b] = store();
    b.inbound(history({ status: "paused", milestones: [] }));
    expect(cards(s)).toHaveLength(0);
  });
});
