import type { ChatMessage } from "@stewart/kernel";
import { STEWART_GUIDANCE_MARKER } from "@stewart/protocol";
import type { AgentDef, RoleDef } from "@stewart/config";
import { agentContext, eligibleChain, type EffectiveConfig } from "@stewart/roles-skills";
import { ChatHistoryStore } from "./history.js";
import { RunLedger } from "@stewart/ledger";
import { HealthBatches, ProjectPaths, projectTools, ToolRegistry } from "@stewart/tools";
import { engineFor as defaultEngineFor } from "@stewart/engines";
import { changeTracker, type ChangeTracker } from "@stewart/tasks";
import type { RunEvent } from "@stewart/protocol";
import { systemPrompt } from "./lead.js";
import { screenCanonical } from "./policyScreen.js";
import type { ManagedChannel } from "@stewart/channels";
import { askUserTool, loadSkillTool, setCheckTool, type Declared } from "./sessionTools.js";
import { ChildRunner } from "./child.js";
import { PlanRunner } from "./plan.js";
import { compactTranscript, type CompactState } from "./compact.js";
import { Grants } from "@stewart/permissions";
import { closeOpenCalls, runGrants, type Contract, type RunState } from "./turnState.js";
import { stepSaver } from "./stepSave.js";
import { errorMessage } from "@stewart/kernel";
import { runTask } from "./taskRun.js";
import type { TaskDeps, TaskResult } from "./taskTypes.js";
import { policyApprove } from "./policyApprove.js";
import { loadEngineState } from "./persist.js";
import type { SessionDeps } from "./sessionTypes.js";

export interface TurnEnv extends SessionDeps {
  policyAnswers: Set<string>;
  history(): Promise<ChatHistoryStore>;
  ledger(): Promise<RunLedger>;
  persist(w: TurnWork): Promise<void>;
}

/** One in-flight turn: what runTurn assembles once and finish/persist share. */
export interface TurnWork {
  runId: string;
  sessionId: string;
  /** D21 conversation grants for this session (external-write "Always"); the gate records into it. */
  convGrants?: Grants;
  /** The active lead resolved once for this turn. */
  lead: RoleDef;
  transcript: ChatMessage[];
  state: Record<string, unknown>;
  rs: RunState;
  /** The lead's set_check declarations for this turn (part of the verify contract). */
  declared: Declared;
  paths: ProjectPaths;
  stateDir: string;
  store: ChatHistoryStore;
  plan: PlanRunner;
  tracker: ChangeTracker;
  /** Coalesced mid-turn persist (user message, tool batches, model turns). */
  stepSave: () => void;
  /** Requests since the last model summary (compaction cooldown). */
  compactState: CompactState;
}

export async function turnWork(env: TurnEnv, runId: string, sessionId: string, turn: { rs: RunState; lead: RoleDef }): Promise<TurnWork> {
  const { rs, lead } = turn;
  const { host, bus } = env;
  const stateDir = await host.workspace.stateDir();
  const store = await env.history();
  const paths = await ProjectPaths.forProject(host, { readRoots: env.config().project.readRoots });
  const tracker = changeTracker(host, { cwd: paths.base, stateDir, sessionId });
  const transcript = (await store.load(sessionId)) ?? [];
  closeOpenCalls(transcript);
  const w: TurnWork = {
    runId, sessionId, lead, rs, stateDir, store, paths, tracker, declared: {}, transcript,
    state: await loadEngineState(host, stateDir, sessionId),
    plan: new PlanRunner({ host, paths, stateDir, sessionId, runId, bus, interaction: env.interaction, tracker, leadId: lead.id }),
    stepSave: () => {},
    compactState: { sinceSummary: Number.POSITIVE_INFINITY },
  };
  w.stepSave = stepSaver(() => env.persist(w), (e) => host.log(`step save failed: ${errorMessage(e)}`));
  return w;
}

async function taskDeps(env: TurnEnv, w: TurnWork): Promise<TaskDeps> {
  const d = env;
  return {
    host: d.host, bus: d.bus, permissions: d.permissions, interaction: d.interaction,
    channelFor: d.channelFor, config: d.config, engineFor: d.engineFor, ledger: await d.ledger(),
    tracker: w.tracker, paths: w.paths, costCapUsd: d.config().settings.costLimit.perRunUsd,
    policyAnswers: d.policyAnswers,
  };
}

export async function task(env: TurnEnv, w: TurnWork, o: { goal: string; contract: () => Contract; baseline?: TaskResult["baseline"]; needs?: { mustChange?: boolean }; planTool: boolean }): Promise<TaskResult> {
  const config = env.config();
  const lead = w.lead;
  const deps = await taskDeps(env, w);
  const chain = eligibleChain(lead, config.roles, config.agents, config.channels);
  if (chain[0]) w.rs.steerable = !(deps.engineFor ?? defaultEngineFor)(deps.channelFor(chain[0].channel).cfg.type).caps.ownContext;
  const children = new ChildRunner({ ...deps, ids: env.ids, stateDir: w.stateDir, sessionId: w.sessionId, runId: w.runId, agent: chain[0], ledger: deps.ledger, parent: w.rs });
  const hostTools = new ToolRegistry([loadSkillTool(config.skills), askUserTool(env.interaction, w.runId, lead.id), ...(children.hasDelegateTargets() ? [children.delegateTool()] : []), children.healthReportTool(), new HealthBatches(env.host, w.paths), setCheckTool(w.declared), ...(env.atlassian ? env.atlassian({ sessionId: w.sessionId, runId: w.runId, roleId: lead.id }) : []), ...(o.planTool ? w.plan.tools() : [])]);
  const tools = new ToolRegistry([...projectTools(env.host, w.paths).for(lead).tools, ...hostTools.tools]);
  const res = await runTask(
    {
      runId: w.runId,
      sessionId: w.sessionId,
      role: lead,
      goal: o.goal,
      transcript: w.transcript,
      system: async () => (await systemPrompt(env.host, lead, config)) + ((await w.plan.systemNote()) ?? ""),
      tools,
      hostTools,
      approve: policyApprove(lead, env.permissions.gate(w.runId, w.rs.controller.signal, runGrants(w.rs), w.convGrants)),
      engineState: w.state,
      contract: o.contract,
      needs: o.needs ?? {},
      interactive: true,
      maxTurns: config.settings.runTurnLimit,
      run: w.rs,
      beforeModelTurn: async (agent: AgentDef, ctx?: { measured?: { tokens: number; len: number } }) => {
        const did = await compact(env, w, agent, { config, measured: ctx?.measured });
        return drainSteers(w, env.channelFor(agent.channel), (ev) => env.bus.emit(ev)) || did;
      },
      onStep: w.stepSave,
      ...(o.baseline ? { baseline: o.baseline } : {}),
    },
    deps,
  );
  const verdict = children.healthVerdict();
  return verdict && res.status === "done" ? { ...res, status: "failed", error: verdict } : res;
}

/** Move accepted steers into the transcript as marked user guidance, effective at the next model turn; persists itself. */
function drainSteers(w: TurnWork, channel: ManagedChannel, emit: (ev: RunEvent) => void): boolean {
  if (!w.rs.steers.length) return false;
  for (const s of w.rs.steers.splice(0)) {
    w.transcript.push({ role: "user", content: `${STEWART_GUIDANCE_MARKER}${s.text}`, ...(s.images?.length ? { images: s.images } : {}) });
  }
  for (const ev of screenCanonical(w.transcript, channel)) emit({ ...ev, runId: w.runId, roleId: w.lead.id } as RunEvent);
  w.stepSave();
  return true;
}

/** Summarise older turns near the window; the plan rides in the system prompt. Skipped when the engine owns context. */
async function compact(env: TurnEnv, w: TurnWork, agent: AgentDef, o: { config: EffectiveConfig; measured?: { tokens: number; len: number } }): Promise<boolean> {
  const { config, measured } = o;
  const channel = env.channelFor(agent.channel);
  if ((env.engineFor ?? defaultEngineFor)(channel.cfg.type).caps.ownContext) return false;
  const did = await compactTranscript({
    host: env.host,
    transcript: w.transcript,
    channel,
    agent,
    window: agentContext(agent, config.channels),
    archivePath: `${w.stateDir}/sessions/${w.sessionId}.archive.jsonl`,
    signal: w.rs.controller.signal,
    measured,
    state: w.compactState,
  });
  if (did) env.host.log(`session ${w.sessionId}: transcript compacted`);
  return did;
}
