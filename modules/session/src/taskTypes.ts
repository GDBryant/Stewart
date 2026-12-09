import type { AgentDef, RoleDef } from "@stewart/config";
import type { ManagedChannel } from "@stewart/channels";
import type { ChatMessage, HostPort } from "@stewart/kernel";
import type { ApproveFn, Permissions } from "@stewart/permissions";
import type { Interaction } from "@stewart/interaction";
import type { RunLedger } from "@stewart/ledger";
import type { RunEvent } from "@stewart/protocol";
import type { EffectiveConfig } from "@stewart/roles-skills";
import type { Engine, WriteRecord } from "@stewart/engines";
import type { Baseline, ChangeTracker, CheckInput, CheckResult } from "@stewart/tasks";
import type { ToolRegistry, ProjectPaths } from "@stewart/tools";
import type { Contract, FinishReason, RunState, TaskState } from "./turnState.js";

export interface TaskSpec {
  runId: string;
  /** Child task id; undefined = the lead turn. */
  taskId?: string;
  /** Engine session id (child: `${sessionId}/${taskId}`). */
  sessionId: string;
  role: RoleDef;
  /** Handover "Goal:" text. */
  goal: string;
  /** Transcript ending with the user message; mutated in place across attempts. */
  transcript: ChatMessage[];
  /** Re-evaluated per attempt (plan notes can appear mid-run). */
  system: () => Promise<string>;
  tools: ToolRegistry;
  hostTools?: ToolRegistry;
  approve: ApproveFn;
  engineState: Record<string, unknown>;
  /** Read at verify time (set_check may have added to it). */
  contract: () => Contract;
  needs?: { cites?: boolean; needsRead?: boolean; schema?: "health"; mustChange?: boolean };
  /** Reuse an existing baseline instead of calling tracker.begin (plan milestone tasks). */
  baseline?: Baseline;
  /** After the whole chain failed: ask the user once (lead only). */
  interactive: boolean;
  /** Turn budget overriding `role.turnBudget` (lead: settings.runTurnLimit). */
  maxTurns?: number;
  /** Shared per-run state: controller/signal, event seq, accrued cost, costCapped. */
  run: RunState;
  beforeModelTurn?: (agent: AgentDef, ctx?: { measured?: { tokens: number; len: number } }) => Promise<boolean | void>;
  onWrite?: (w: WriteRecord) => void;
  onStep?: () => void | Promise<void>;
}


export interface TaskDeps {
  host: HostPort;
  bus: { emit(ev: RunEvent): void };
  permissions: Permissions;
  /** Required only for `interactive` tasks (the lead). */
  interaction?: Interaction;
  channelFor: (id: string) => ManagedChannel;
  config: () => EffectiveConfig;
  engineFor?: (channelType: string) => Engine;
  ledger: RunLedger;
  tracker: ChangeTracker;
  paths: ProjectPaths;
  costCapUsd: number;
  policyAnswers: Set<string>;
}

export interface TaskResult {
  status: "done" | "failed" | "cancelled";
  reason: FinishReason;
  error?: string;
  /** Last verify result (absent when no attempt reached verify). */
  check?: CheckResult;
  /** tracker.diff(baseline) at the end; undefined when tracking is unavailable. */
  changed: string[] | undefined;
  baseline: Baseline;
  reply: string;
  agentId?: string;
  /** The contract used at the last verify (or current one if no verify ran). */
  contract: Contract;
}

export interface Verify {
  res: CheckResult;
  input: CheckInput;
  contract: Contract;
}

export interface Loop {
  last: Verify | undefined;
  prev: AgentDef | undefined;
  agent: AgentDef | undefined;
  /** Agent ids already attempted in this chain; feeds the loop-guard divert's `tried` exclusion. */
  tried: Set<string>;
}

export interface Ctx {
  spec: TaskSpec;
  deps: TaskDeps;
  ts: TaskState;
  st: Loop;
}
