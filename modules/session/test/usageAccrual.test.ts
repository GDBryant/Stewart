import { describe, expect, it, vi } from "vitest";
import { accumulateCost, type AccrueCostArgs, type CostAccrual } from "../src/usage.js";
import type { RunLedger } from "@stewart/ledger";

function harness(capUsd: number): { args: AccrueCostArgs; run: CostAccrual; emit: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> } {
  const run: CostAccrual = { accrued: 0, costCapped: false, controller: new AbortController() };
  const emit = vi.fn();
  const record = vi.fn(async () => ({}));
  const args: AccrueCostArgs = {
    run,
    cost: 0,
    capUsd,
    bus: { emit },
    base: { runId: "r1", roleId: "lead", taskId: "t1" },
    ledger: { record } as unknown as RunLedger,
    entry: { runId: "r1", roleId: "lead", agentId: "a1", model: "m", billing: "reported", inTokens: 1, outTokens: 2 },
  };
  return { args, run, emit, record };
}

describe("accumulateCost", () => {
  it("accumulates cost, ledgers each call and trips the cap once accrued exceeds it", async () => {
    const h = harness(1);
    await accumulateCost({ ...h.args, cost: 0.6 });
    expect(h.run.accrued).toBeCloseTo(0.6);
    expect(h.run.costCapped).toBe(false);
    expect(h.emit).not.toHaveBeenCalled();

    await accumulateCost({ ...h.args, cost: 0.6 });
    expect(h.run.accrued).toBeCloseTo(1.2);
    expect(h.record).toHaveBeenCalledTimes(2);
    expect(h.record).toHaveBeenLastCalledWith(expect.objectContaining({ runId: "r1", agentId: "a1", costUsd: 0.6 }));
    expect(h.run.costCapped).toBe(true);
    expect(h.run.controller.signal.aborted).toBe(true);
    expect(h.emit).toHaveBeenCalledWith({ kind: "cost.limit_reached", runId: "r1", roleId: "lead", taskId: "t1", capUsd: 1, accruedUsd: expect.closeTo(1.2) });
  });

  it("does nothing past the cap when the cap is 0 (no cap)", async () => {
    const h = harness(0);
    await accumulateCost({ ...h.args, cost: 50 });
    expect(h.run.accrued).toBe(50);
    expect(h.run.costCapped).toBe(false);
    expect(h.run.controller.signal.aborted).toBe(false);
    expect(h.emit).not.toHaveBeenCalled();
  });

  it("does nothing beyond ledgering when the call costs nothing", async () => {
    const h = harness(1);
    await accumulateCost({ ...h.args, cost: 0 });
    expect(h.run.accrued).toBe(0);
    expect(h.run.costCapped).toBe(false);
    expect(h.run.controller.signal.aborted).toBe(false);
    expect(h.emit).not.toHaveBeenCalled();
    expect(h.record).toHaveBeenCalledWith(expect.objectContaining({ costUsd: 0 }));
  });
});
