import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, fireEvent, act } from "@testing-library/preact";
import { App } from "../src/App.js";
import { Store } from "../src/state.js";
import { MockBridge } from "../src/bridge.js";

afterEach(cleanup);

function mk() {
  const bridge = new MockBridge();
  const store = new Store(bridge);
  render(<App store={store} />);
  return { bridge, store };
}

const ev = (kind: string, extra: Record<string, unknown> = {}) => ({ type: "event" as const, ev: { kind, runId: "r1", ...extra } as never });

const startPlan = (bridge: MockBridge) => {
  bridge.inbound(ev("run.started", { title: "x" }));
  bridge.inbound(ev("plan.approved", { milestoneCount: 2 }));
  bridge.inbound(ev("milestone.started", { milestoneId: "m1", title: "first" }));
  bridge.inbound(ev("milestone.started", { milestoneId: "m2", title: "second" }));
};

const kids = () => [...document.querySelector(".items")!.children];
const planIdx = () => kids().findIndex((el) => el.classList.contains("plan"));
const itemIdx = (needle: string) => kids().findIndex((el) => el.textContent?.includes(needle));

describe("plan card", () => {
  it("pins the live plan, then anchors it into the transcript when the last milestone completes", () => {
    const { bridge, store } = mk();
    act(() => startPlan(bridge));
    expect(store.state.plan?.active).toBe(true);
    expect(document.querySelector(".card.plan")).toBeTruthy();

    act(() => {
      bridge.inbound(ev("milestone.done", { milestoneId: "m1" }));
    });
    expect(store.state.plan?.active).toBe(true);

    act(() => {
      bridge.inbound(ev("milestone.done", { milestoneId: "m2" }));
      bridge.inbound(ev("run.finished", { status: "done" }));
    });
    expect(store.state.plan).toBeUndefined();
    const anchored = store.state.items.find((i) => i.plan);
    expect(anchored?.plan?.milestones.map((m) => m.status)).toEqual(["done", "done"]);

    act(() => store.composer.send("next question"));
    expect(planIdx()).toBeGreaterThanOrEqual(0);
    expect(itemIdx("next question")).toBeGreaterThan(planIdx());
  });

  it("keeps a failed plan pinned and resumable instead of anchoring it", () => {
    const { bridge, store } = mk();
    act(() => {
      startPlan(bridge);
      bridge.inbound(ev("milestone.failed", { milestoneId: "m1", error: "boom" }));
    });
    expect(store.state.plan?.active).toBe(true);
    expect(store.state.items.every((i) => !i.plan)).toBe(true);
    expect(screen.getByText("Resume plan")).toBeTruthy();
  });

  it("clears the plan card on New chat", () => {
    const { bridge, store } = mk();
    act(() => {
      startPlan(bridge);
      bridge.inbound(ev("run.finished", { status: "done" }));
    });
    expect(document.querySelector(".card.plan")).toBeTruthy();
    fireEvent.click(screen.getByText("New chat"));
    expect(store.state.plan).toBeUndefined();
    expect(store.state.items).toEqual([]);
    expect(document.querySelector(".card.plan")).toBeNull();
  });

  it("anchors a completed plan restored from history instead of pinning it", () => {
    const { bridge, store } = mk();
    act(() =>
      bridge.inbound({
        type: "history.messages",
        sessionId: "s1",
        messages: [{ role: "user", content: "earlier" }],
        plan: { goal: "g", status: "done", milestones: [{ id: "m1", title: "t", status: "done" }] },
      }),
    );
    expect(store.state.plan).toBeUndefined();
    expect(store.state.items.at(-1)?.plan?.goal).toBe("g");

    act(() => store.composer.send("more"));
    expect(itemIdx("more")).toBeGreaterThan(planIdx());
  });

  it("keeps an active plan restored from history pinned for resume", () => {
    const { bridge, store } = mk();
    act(() =>
      bridge.inbound({
        type: "history.messages",
        sessionId: "s1",
        messages: [{ role: "user", content: "earlier" }],
        plan: { goal: "g", status: "paused", milestones: [{ id: "m1", title: "t", status: "pending" }] },
      }),
    );
    expect(store.state.plan?.active).toBe(true);
    expect(store.state.items.every((i) => !i.plan)).toBe(true);
  });
});

describe("plan card settle (P2)", () => {
  it("does not drop a late milestone.failed after the card was archived by the last done", () => {
    const { bridge, store } = mk();
    act(() => {
      startPlan(bridge);
      bridge.inbound(ev("milestone.done", { milestoneId: "m1" }));
      bridge.inbound(ev("milestone.done", { milestoneId: "m2" }));
      // The card settles on the run finishing (or plan.completed), not on the last milestone.
      bridge.inbound(ev("run.finished", { status: "done" }));
    });
    // The live card is archived by the run.finished net.
    expect(store.state.plan).toBeUndefined();
    expect(store.state.items.some((i) => i.plan)).toBe(true);

    // A late m1 failure (a second run's out-of-order event) must land in the archived card, not be dropped.
    act(() => {
      bridge.inbound(ev("milestone.failed", { milestoneId: "m1", error: "late boom" }));
    });
    const card = store.state.items.find((i) => i.plan);
    expect(store.state.plan).toBeUndefined();
    expect(card?.plan?.milestones.map((m) => m.id + ":" + m.status)).toEqual(["m1:failed", "m2:done"]);
  });

  it("safety net: archives a live plan at run end when every milestone is terminal", () => {
    const { bridge, store } = mk();
    act(() => {
      startPlan(bridge);
      // m1 failed, m2 done: the card is pinned (failed keeps it active), not archived.
      bridge.inbound(ev("milestone.failed", { milestoneId: "m1", error: "boom" }));
      bridge.inbound(ev("milestone.done", { milestoneId: "m2" }));
    });
    expect(store.state.plan?.active).toBe(true);
    // Run 2: m1 fails again — all milestones terminal — then the run ends done.
    act(() => {
      bridge.inbound(ev("run.started", { runId: "r2", title: "resume" }));
      bridge.inbound(ev("milestone.started", { runId: "r2", milestoneId: "m1", title: "first" }));
      bridge.inbound(ev("milestone.failed", { runId: "r2", milestoneId: "m1", error: "boom" }));
      bridge.inbound(ev("run.finished", { runId: "r2", status: "done" }));
    });
    expect(store.state.plan).toBeUndefined();
    const card = store.state.items.filter((i) => i.plan).at(-1);
    expect(card?.plan?.active).toBe(false);
    expect(card?.plan?.milestones.map((m) => m.id + ":" + m.status)).toEqual(["m1:failed", "m2:done"]);
  });

  it("safety net: leaves a resumable live plan pinned when milestones remain non-terminal", () => {
    const { bridge, store } = mk();
    act(() => {
      startPlan(bridge);
      bridge.inbound(ev("milestone.done", { milestoneId: "m1" }));
      bridge.inbound(ev("run.finished", { status: "done" }));
    });
    // m2 is still running -> the plan is resumable and stays pinned with Resume.
    expect(store.state.plan?.active).toBe(true);
    expect(store.state.items.every((i) => !i.plan)).toBe(true);
    expect(screen.getByText("Resume plan")).toBeTruthy();
  });

  it("regression: live repro sequence ends with a single settled card and no live plan", () => {
    const { bridge, store } = mk();
    // Run 1: M1..M5 plan; M1 done, M2 failed, run ends done with M3..M5 still pending
    // (the live plan stays pinned as resumable).
    act(() => {
      bridge.inbound(ev("run.started", { runId: "r1", title: "x" }));
      bridge.inbound(ev("plan.approved", { runId: "r1", milestoneCount: 5 }));
      for (const [id, title] of [["m1", "one"], ["m2", "two"], ["m3", "three"], ["m4", "four"], ["m5", "five"]]) {
        bridge.inbound(ev("milestone.started", { runId: "r1", milestoneId: id, title }));
      }
      bridge.inbound(ev("milestone.done", { runId: "r1", milestoneId: "m1" }));
      bridge.inbound(ev("milestone.failed", { runId: "r1", milestoneId: "m2", error: "boom" }));
      bridge.inbound(ev("run.finished", { runId: "r1", status: "done" }));
    });
    expect(store.state.plan?.active).toBe(true);
    // Run 2 (resume): M3..M5 complete (the last done archives the card), then a late M2
    // milestone.failed arrives after the archive.
    act(() => {
      bridge.inbound(ev("run.started", { runId: "r2", title: "resume" }));
      bridge.inbound(ev("milestone.done", { runId: "r2", milestoneId: "m3" }));
      bridge.inbound(ev("milestone.done", { runId: "r2", milestoneId: "m4" }));
      bridge.inbound(ev("milestone.done", { runId: "r2", milestoneId: "m5" }));
      bridge.inbound(ev("milestone.failed", { runId: "r2", milestoneId: "m2", error: "late boom" }));
      bridge.inbound(ev("run.finished", { runId: "r2", status: "done" }));
    });
    expect(store.state.plan).toBeUndefined();
    const cards = store.state.items.filter((i) => i.plan);
    expect(cards.length).toBe(1);
    const final = cards[0]!.plan!;
    expect(final.active).toBe(false);
    const byId = Object.fromEntries(final.milestones.map((m) => [m.id, m.status]));
    expect(byId["m1"]).toBe("done");
    expect(byId["m2"]).toBe("failed");
    expect(["m3", "m4", "m5"].every((k) => byId[k] === "done")).toBe(true);
  });
});
