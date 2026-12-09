import type { AgentDef } from "@stewart/config";
import type { RunEvent } from "@stewart/protocol";
import { costOfCall, type RunLedger } from "@stewart/ledger";

/** What recording a child's usage needs from the run: shared accrual, the cap and the bus. */
export interface UsageCtx {
  bus: { emit(ev: RunEvent): void };
  runId: string;
  taskId: string;
  role: { id: string };
  agent: AgentDef;
  ledger: RunLedger;
  parent: { controller: AbortController; accrued: number; costCapped: boolean };
  costCapUsd: number;
}

/** The run-level cost accrual: running total, cap flag and the switch that aborts the run. */
export interface CostAccrual {
  accrued: number;
  costCapped: boolean;
  controller: AbortController;
}

export interface AccrueCostArgs {
  run: CostAccrual;
  cost: number;
  capUsd: number;
  bus: { emit(ev: RunEvent): void };
  base: { runId: string; roleId: string; taskId?: string };
  ledger: RunLedger;
  entry: Omit<Parameters<RunLedger["record"]>[0], "costUsd">;
}

/** Add one call's cost to the run, ledger it, and abort the run once accrued cost exceeds the cap (0 = no cap). */
export async function accumulateCost(a: AccrueCostArgs): Promise<void> {
  a.run.accrued += a.cost;
  await a.ledger.record({ ...a.entry, costUsd: a.cost });
  if (a.capUsd > 0 && a.run.accrued > a.capUsd) {
    a.run.costCapped = true;
    a.bus.emit({ kind: "cost.limit_reached", ...a.base, capUsd: a.capUsd, accruedUsd: a.run.accrued });
    a.run.controller.abort();
  }
}

/** Ledger one child request, add it to the run's accrued cost, and abort the run past the cap. */
export async function recordUsage(ev: { inTokens: number; outTokens: number; costUsd?: number }, c: UsageCtx): Promise<void> {
  await accumulateCost({
    run: c.parent,
    cost: ev.costUsd ?? costOfCall(c.agent, { in: ev.inTokens, out: ev.outTokens }, undefined),
    capUsd: c.costCapUsd,
    bus: c.bus,
    base: { runId: c.runId, roleId: c.role.id, taskId: c.taskId },
    ledger: c.ledger,
    entry: { runId: c.runId, roleId: c.role.id, agentId: c.agent.id, model: c.agent.model, billing: c.agent.billing ?? "reported", inTokens: ev.inTokens, outTokens: ev.outTokens },
  });
}
