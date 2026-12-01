import type { AgentDef, RoleDef } from "@stewart/config";
import type { DelegateCheck } from "./delegateArgs.js";
import type { TaskDeps } from "./taskTypes.js";
import type { RunState } from "./turnState.js";

/** Everything ChildRunner needs beyond the shared task-run deps. */
export interface ChildDeps extends TaskDeps {
  ids: { next(prefix: string): string };
  stateDir: string;
  runId: string;
  sessionId: string;
  /** The lead's first eligible agent: fallback display/ledger agent for task.started. */
  agent: AgentDef | undefined;
  /** Shared counters with the parent turn: accrued cost, stream seq, cancel signal. */
  parent: RunState;
}

/** One delegated task (depth 1: children never get delegate/health_report). */
export interface ChildJob {
  role: RoleDef;
  taskId: string;
  task: string;
  report: "text" | "health";
  check?: DelegateCheck;
  scope?: string[];
}
