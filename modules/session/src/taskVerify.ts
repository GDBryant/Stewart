import type { RoleDef } from "@stewart/config";
import { decide, roleIsReadOnly } from "@stewart/tools";
import { evidenceText, runCheck, type Baseline, type Check, type CheckInput, type Evidence, type ExternalCite } from "@stewart/tasks";
import { abortRace, AbortedRun, lastReply, runGrants, type ContractCommand, type TaskState } from "./turnState.js";
import { mergeWrites } from "./changedMerge.js";
import { evBase } from "./taskEvents.js";
import type { Ctx, TaskSpec, Verify } from "./taskTypes.js";

function inputFor(spec: TaskSpec, ts: TaskState, changed: string[] | undefined): CheckInput {
  return { reply: lastReply(spec.transcript), writes: ts.writes, changed, reads: ts.reads };
}

async function gateCommand(c: Ctx, cmd: ContractCommand, n: number): Promise<Evidence | undefined> {
  const { spec, deps } = c;
  if (cmd.approved) return undefined;
  const gate = deps.permissions.gate(spec.runId, spec.run.controller.signal, runGrants(spec.run));
  const call = { id: `check-${spec.taskId ?? spec.role.id}-${n}`, name: "verify_command", arguments: { command: cmd.argv } };
  const d = await gate(call, { kind: "command", command: cmd.argv.join(" "), cwd: "." }, { roleId: spec.role.id, ...(spec.taskId ? { taskId: spec.taskId } : {}) });
  return d.kind === "approved" ? undefined : { code: "command_denied", ok: false, detail: `check command not approved: ${cmd.argv.join(" ")}` };
}

function externalCite(c: Ctx): (token: string, near: string[]) => Promise<ExternalCite | null> {
  const { spec, deps, ts } = c;
  let n = 0;
  return async (token, near) => {
    const abs = await deps.paths.resolveExternalCitation(token, near);
    if (!abs) return null;
    ts.externalCites ??= new Map();
    const memo = ts.externalCites.get(abs);
    if (memo) return { status: memo, abs };
    const gate = deps.permissions.gate(spec.runId, spec.run.controller.signal, runGrants(spec.run));
    const call = { id: `cite-${spec.taskId ?? spec.role.id}-${n++}`, name: "external_citation", arguments: { path: abs, cited: token } };
    const d = await gate(call, { kind: "other", category: "EXTERNAL_CITES" }, { roleId: spec.role.id, ...(spec.taskId ? { taskId: spec.taskId } : {}) });
    const status = d.kind === "approved" ? "allow" : "deny";
    ts.externalCites.set(abs, status);
    return { status, abs };
  };
}

function pathRuleFor(role: RoleDef): ((p: string) => string | null) | undefined {
  const deny = (p: string) => {
    const d = decide(role, { kind: "write", path: p });
    return d.allow ? null : d.reason;
  };
  return roleIsReadOnly(role) || role.writePaths.length ? deny : undefined;
}

export async function verify(c: Ctx, baseline: Baseline): Promise<Verify> {
  const { spec, deps, ts } = c;
  if (spec.run.controller.signal.aborted) throw new AbortedRun();
  const contract = spec.contract();
  const changed = mergeWrites(await abortRace(deps.tracker.diff(baseline), spec.run), ts.writes, deps.paths);
  const input = inputFor(spec, ts, changed);
  const cmds = contract.commands.filter((x) => !x.whenChanged || changed === undefined || changed.length > 0);
  const denied: Evidence[] = [];
  const approved: string[][] = [];
  for (const [i, x] of cmds.entries()) {
    const d = await gateCommand(c, x, i);
    if (d) denied.push(d);
    else approved.push(x.argv);
  }
  const check: Check = { files: contract.files, commands: approved.length ? approved : undefined, pathRule: pathRuleFor(spec.role), ...spec.needs };
  const ran = await abortRace(
    runCheck({ check, input, host: deps.host, cwd: deps.paths.base, signal: spec.run.controller.signal, externalCite: externalCite(c) }),
    spec.run,
  );
  const res = { passed: ran.passed && !denied.length, evidence: [...denied, ...ran.evidence] };
  deps.bus.emit({ kind: "check.result", ...evBase(spec), passed: res.passed, evidence: evidenceText(res.evidence) });
  return { res, input, contract };
}
