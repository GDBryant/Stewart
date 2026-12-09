import type { AgentDef, RoleDef } from "@stewart/config";
import { avoidedModels, eligibleChain, pickIndependent, primaryAgent, resolveActiveLead } from "@stewart/roles-skills";
import type { ChatMessage, Json } from "@stewart/kernel";
import { errorMessage } from "@stewart/kernel";
import type { ApproveFn } from "@stewart/permissions";
import { roleIsReadOnly, ToolRegistry, type Tool } from "@stewart/tools";
import { projectTools } from "@stewart/tools";
import { healthReportInstruction } from "@stewart/tasks";
import { loadSkillTool } from "./sessionTools.js";
import { stepSaver } from "./stepSave.js";
import type { ChildDeps, ChildJob } from "./childTypes.js";
import { ChildLimiter } from "./childLimits.js";
import { functionSchema, parseCheck, strings } from "./delegateArgs.js";
import { HealthTracker } from "./healthJobs.js";
import { runFunctionTask } from "./functionTask.js";
import { systemPrompt } from "./lead.js";
import { policyApprove } from "./policyApprove.js";
import { err, runGrants, type Contract } from "./turnState.js";
import { runTask } from "./taskRun.js";
import type { TaskResult } from "./taskTypes.js";

const REPLY_CAP = 8000;

function capReply(raw: string): string {
  if (raw.length <= REPLY_CAP) return raw;
  const head = Math.ceil(REPLY_CAP * 0.7);
  return `${raw.slice(0, head)}\n[reply truncated: ${raw.length - REPLY_CAP} chars omitted]\n${raw.slice(-Math.floor(REPLY_CAP * 0.3))}`;
}

type ChildRequest = Omit<ChildJob, "taskId"> & { chosen: AgentDef | undefined; independent: boolean };

/** Per-lead-run child runs behind the delegate/health_report tools. Depth 1: children never get these tools. */
export class ChildRunner {
  private readonly limits = new ChildLimiter();
  private readonly health: HealthTracker;

  constructor(private readonly d: ChildDeps) {
    this.health = new HealthTracker(d);
  }

  /** Enabled non-lead roles: the delegate enum, rebuilt from live config every time. Empty means the tool is omitted. */
  hasDelegateTargets(): boolean {
    return this.delegateTargets().length > 0;
  }

  private delegateTargets(): string[] {
    const cfg = this.d.config();
    const leadId = resolveActiveLead(cfg.roles)?.role.id;
    return cfg.roles.filter((r) => r.enabled && r.id !== leadId).map((r) => r.id);
  }

  delegateTool(): Tool {
    const roles = this.delegateTargets();
    return {
      spec: {
        name: "delegate",
        description: "Delegate a task to another role and get its report. Read-only roles run in parallel; roles that can write run one at a time. `check` is verified by code afterwards: files that must exist, a command (argv) that must exit 0.",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: {
            role: { type: "string", enum: roles },
            task: { type: "string" },
            report: { type: "string", enum: ["text", "health"] },
            schema: { type: "object", description: "Required for roles of kind function: the JSON Schema of the object they return." },
            check: {
              type: "object",
              additionalProperties: false,
              properties: { files: { type: "array", items: { type: "string" } }, command: { type: "array", items: { type: "string" } } },
            },
            scope: { type: "array", items: { type: "string" }, description: "Health report scope entries: path or path:start-end" },
          },
          required: ["role", "task"],
        },
      },
      requiresApproval: false,
      parallel: true,
      noTimeout: true,
      execute: async (args) => this.delegate(args),
    };
  }

  healthReportTool(): Tool {
    return {
      spec: {
        name: "health_report",
        description: "Merge this run's health reports, write the combined report file and return the rendered text.",
        parameters: { type: "object", additionalProperties: false, properties: {} },
      },
      requiresApproval: false,
      execute: async () => this.health.report(),
    };
  }

  private childRequest(args: Json): ChildRequest {
    const roleId = String(args.role ?? "");
    const role = this.d.config().roles.find((r) => r.id === roleId);
    const leadId = resolveActiveLead(this.d.config().roles)?.role.id;
    if (!role || role.id === leadId || !role.enabled) throw new Error(`unknown delegate role '${roleId}'`);
    const report = args.report === undefined ? "text" : String(args.report);
    this.checkReport(role, report);
    const scope = strings(args.scope);
    if (report === "health" && roleIsReadOnly(role) && !scope?.length) throw new Error("health report needs scope entries");
    return { role, task: String(args.task ?? ""), report: report as "text" | "health", check: parseCheck(args.check), scope, ...this.pickAgent(role) };
  }

  /** Independent agent pick: first eligible chain agent not sharing a model with an enabled `distinctFrom` role; otherwise the first (or the deps fallback), flagged `independent: false`. */
  private pickAgent(role: RoleDef): { chosen: AgentDef | undefined; independent: boolean } {
    const cfg = this.d.config();
    const avoid = avoidedModels(role, cfg.roles, cfg.agents);
    const chain = eligibleChain(role, cfg.roles, cfg.agents, cfg.channels);
    if (chain.length) {
      const pick = pickIndependent(chain, avoid);
      return { chosen: pick.agent ?? this.d.agent, independent: pick.independent };
    }
    const fallback = this.d.agent;
    return { chosen: fallback, independent: !fallback || !avoid.has(`${fallback.channel}/${fallback.model}`) };
  }

  /**
   * Task-local role copy pinning the chosen agent, so `roleChainIds` (and admission, events, the
   * run) all use it; the persisted config is not mutated. Only a non-independent pick drops the
   * secondary — it must run on the shared model, so the chain collapses to the chosen agent. An
   * independent pick is the first eligible chain agent anyway, and the role's secondary stays as
   * its escalation target (children escalate along their chain).
   */
  private withChosenAgent(role: RoleDef, chosen: AgentDef, independent: boolean): RoleDef {
    return independent ? { ...role, agent: chosen.id } : { ...role, agent: chosen.id, secondary: undefined };
  }

  /** The enabled distinctFrom role whose primary agent shares the model with `chosen`, for the non-independent warning. */
  private sharedWith(role: RoleDef, chosen: AgentDef | undefined): string | undefined {
    if (!chosen) return undefined;
    const cfg = this.d.config();
    const key = `${chosen.channel}/${chosen.model}`;
    for (const id of role.distinctFrom ?? []) {
      const other = cfg.roles.find((r) => r.id === id);
      if (!other || other.enabled === false || other.id === role.id) continue;
      const p = primaryAgent(other, cfg.roles, cfg.agents);
      if (p && `${p.channel}/${p.model}` === key) return other.id;
    }
    return undefined;
  }

  private async delegate(args: Json): Promise<string> {
    const req = this.childRequest(args);
    let out: string;
    if (req.role.kind === "function") out = await this.limits.limited(() => this.admitted(req.chosen, () => runFunctionTask(this.d, req.role, req.task, functionSchema(args.schema))));
    else {
      const run = () => this.limits.limited(() => this.childTurn(req));
      out = await (roleIsReadOnly(req.role) ? this.limits.asReader(run) : this.limits.asWriter(run));
    }
    return req.independent ? out : `${this.independenceWarning(req)}\n${out}`;
  }

  private independenceWarning(req: ChildRequest): string {
    const { role, chosen } = req;
    return `[Stewart] warning: ${role.id} ran on ${chosen ? `${chosen.channel}/${chosen.model}` : "the lead agent"}, the same model as ${this.sharedWith(role, chosen) ?? "a distinctFrom role"} — independent review is weakened.`;
  }

  private checkReport(role: RoleDef, report: string): void {
    if (report !== "text" && report !== "health") throw new Error(`unknown report mode '${report}'`);
    if (report === "health" && role.kind === "function") throw new Error(`role '${role.id}' cannot report health`);
    if (report === "health" && roleIsReadOnly(role) && !role.skills.includes("code-health")) {
      const able = this.delegateTargets().filter((id) => { const r = this.d.config().roles.find((x) => x.id === id); return r && roleIsReadOnly(r) && r.skills.includes("code-health"); });
      throw new Error(`role '${role.id}' cannot report health (no code-health skill); use ${able.length ? able.join(", ") : "no configured role"}`);
    }
  }

  /** Holds one admission slot on the chosen agent's channel for the whole task, so a channel with maxParallel N never has more than N delegated tasks running (the rest wait as pending). */
  private async admitted<T>(agent: AgentDef | undefined, fn: () => Promise<T>): Promise<T> {
    const release = await this.admitChannel(agent);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async admitChannel(agent: AgentDef | undefined): Promise<() => void> {
    if (!agent) return () => {};
    try {
      return await this.d.channelFor(agent.channel).admit();
    } catch {
      return () => {}; // unknown channel: the run itself reports it
    }
  }

  private childApprove(role: RoleDef): ApproveFn {
    return policyApprove(role, this.d.permissions.gate(this.d.runId, this.d.parent.controller.signal, runGrants(this.d.parent)));
  }

  private async childTurn(req: ChildRequest): Promise<string> {
    const { bus, ids } = this.d;
    const { role, task } = req;
    const taskId = ids.next("task");
    bus.emit({ kind: "task.created", runId: this.d.runId, taskId, roleId: role.id, title: task.slice(0, 80) });
    let res: TaskResult;
    try {
      res = await this.admitted(req.chosen, () => {
        bus.emit({ kind: "task.started", runId: this.d.runId, taskId, roleId: role.id, agentId: req.chosen?.id ?? "" });
        return this.runChild({ ...req, taskId, role: req.chosen ? this.withChosenAgent(role, req.chosen, req.independent) : role });
      });
    } catch (e) {
      bus.emit({ kind: "task.failed", runId: this.d.runId, taskId, roleId: role.id, error: err(e) });
      throw e;
    }
    const reply = capReply(res.reply);
    const line = `status: ${res.status === "done" ? "done" : "failed"}`;
    if (res.status === "done") return `${line}\n${reply}`;
    const check = `check: ${res.error ?? "failed"}`;
    return req.report === "health" ? `${line}\n${check}\nWorker output failed validation; call health_report for merged coverage.` : `${line}\n${reply}\n${check}`;
  }

  private contract(job: ChildJob): () => Contract {
    const writable = !roleIsReadOnly(job.role);
    return () => ({
      commands: [
        ...(writable ? this.d.config().project.verify.map((argv) => ({ argv, approved: false, whenChanged: true })) : []),
        ...(job.check?.command ? [{ argv: job.check.command, approved: false }] : []),
      ],
      files: job.check?.files ?? [],
    });
  }

  private async runChild(job: ChildJob): Promise<TaskResult> {
    const { role, taskId, task, report } = job;
    const ro = roleIsReadOnly(role);
    this.health.start(job);
    const taskText = report === "health" ? `${healthReportInstruction(job.scope)}

${task}` : task;
    const transcript: ChatMessage[] = [{ role: "user", content: taskText }];
    const stepSave = stepSaver(() => this.persistChild(taskId, transcript), (e) => this.d.host.log(`child step save failed (${taskId}): ${errorMessage(e)}`));
    const tools = new ToolRegistry([...projectTools(this.d.host, this.d.paths).for(role).tools, loadSkillTool(this.d.config().skills)]);
    let res: TaskResult;
    try {
      res = await runTask(
        {
          runId: this.d.runId,
          taskId,
          sessionId: `${this.d.sessionId}/${taskId}`,
          role,
          goal: taskText,
          transcript,
          system: () => systemPrompt(this.d.host, role, this.d.config()),
          tools,
          approve: this.childApprove(role),
          engineState: {},
          contract: this.contract(job),
          needs: { cites: ro, needsRead: ro, ...(report === "health" ? { schema: "health" as const, healthScope: job.scope ?? [] } : {}) },
          interactive: false,
          run: this.d.parent,
          onStep: stepSave,
        },
        this.d,
      );
    } catch (e) {
      this.health.fail(job, err(e));
      throw e;
    }
    return this.finishChild(job, transcript, res);
  }

  private async finishChild(job: ChildJob, transcript: ChatMessage[], res: TaskResult): Promise<TaskResult> {
    const { role, taskId, report } = job;
    await this.persistChild(taskId, transcript);
    const ok = res.status === "done";
    if (ok && report === "health") this.health.keep(taskId, res.reply);
    this.health.mark(job, res);
    if (ok) this.d.bus.emit({ kind: "task.done", runId: this.d.runId, taskId, roleId: role.id, summary: res.reply.split("\n")[0] ?? "" });
    else this.d.bus.emit({ kind: "task.failed", runId: this.d.runId, taskId, roleId: role.id, error: res.error ?? "failed" });
    return res;
  }

  private async persistChild(taskId: string, transcript: ChatMessage[]): Promise<void> {
    try {
      await this.d.host.files.writeAtomic(`${this.d.stateDir}/sessions/${this.d.sessionId}/${taskId}.json`, JSON.stringify(transcript));
    } catch (e) {
      this.d.host.log(`child transcript save failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  healthVerdict(): string | undefined {
    return this.health.healthVerdict();
  }
}
