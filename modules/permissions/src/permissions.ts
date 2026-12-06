import type { ToolCall } from "@stewart/kernel";
import { approvalPrompt, type Interaction, type PromptTag } from "@stewart/interaction";
import { Grants } from "./grants.js";
import { categoryOf, type ToolPreview } from "./preview.js";

/** The outcome of one approval: the shared decision type used by the permissions gate and the agent loop. */
export type ApprovalDecision = { kind: "approved" } | { kind: "rejected"; reason: string };
export type PermissionDecision = ApprovalDecision;
/** What the tool loop calls to approve one tool call. */
export type ApprovalGate = (call: ToolCall, preview: ToolPreview | null) => Promise<ApprovalDecision>;

export interface PermissionRequest {
  tool: string;
  args: unknown;
  preview: ToolPreview | null;
}

export type ApproveFn = (call: ToolCall, preview: ToolPreview | null, meta?: { roleId?: string; taskId?: string }) => Promise<PermissionDecision>;

/** `runGrants` may be a bare `Grants` (legacy callers) or a `{ run, conv }` bag (D21 conversation grants). */
type GrantBag = Grants | { run: Grants; conv?: Grants };

function bags(runGrants: GrantBag): { run: Grants; conv?: Grants } {
  const bag = runGrants as { run?: Grants };
  return bag?.run instanceof Grants ? { run: bag.run, conv: (bag as { conv?: Grants }).conv } : { run: runGrants as Grants };
}

/** The D21 external-write group of a preview, or undefined. */
function groupOf(preview: ToolPreview | null | undefined): string | undefined {
  return preview?.kind === "other" ? preview.external?.group : undefined;
}

/** `groupOf`, never throwing: a malformed preview under bypass is treated as non-external (bypass allows, fail-open like before). */
function safeGroup(preview: ToolPreview | null | undefined): string | undefined {
  try {
    return groupOf(preview);
  } catch {
    return undefined;
  }
}

/** D21: only a run grant on the per-issue category or a conversation grant on the group covers an external write. */
function externalAllowed(runGrants: Grants, convGrants: Grants | undefined, group: string, preview: ToolPreview | null): "allow" | "ask" {
  const cat = categoryOf(preview) ?? "OTHER";
  return runGrants.isGranted(cat, preview) || (convGrants?.isGranted(group, preview) ?? false) ? "allow" : "ask";
}

/** "Always" on a preview: external writes go to the conversation grants (or a chat run grant when there is no
 *  conversation set, D21) so they never outlive the run; everything else records a project-wide session grant. */
function recordAlways(session: Grants, run: Grants, conv: Grants | undefined, info: { group?: string; cat: string; preview: ToolPreview | null }): void {
  if (info.group !== undefined) {
    if (conv) conv.record("always", info.group, info.preview);
    else run.record("chat", info.cat, info.preview);
    return;
  }
  session.record("always", info.cat, info.preview);
}

/** Where grant policy meets prompting: session grants + run grants decide; otherwise one approval card on the Interaction. */
export class Permissions {
  private session = new Grants();
  private bypassOn = false;

  constructor(private readonly interaction: Pick<Interaction, "ask">) {}

  /** Bypass mode: every call that would prompt is auto-approved (no grants recorded). Role policy runs before the gate and still applies. */
  get bypass(): boolean {
    return this.bypassOn;
  }

  setBypass(on: boolean): void {
    this.bypassOn = on;
  }

  /** `allow` when bypass is on or a run or session grant covers the call; any internal error yields `ask` (fail closed).
   *  External previews (D21): bypass is ignored; only the run grant (per-issue category) or the conversation
   *  grant (external group) covers them — `Permissions.session` is never consulted. */
  decide(req: PermissionRequest, runGrants: Grants, convGrants?: Grants): "allow" | "ask" {
    if (this.bypassOn) return safeGroup(req.preview) === undefined ? "allow" : "ask";
    try {
      const group = groupOf(req.preview);
      if (group !== undefined) return externalAllowed(runGrants, convGrants, group, req.preview); // D21
      const cat = categoryOf(req.preview) ?? "OTHER";
      return runGrants.isGranted(cat, req.preview) || this.session.isGranted(cat, req.preview) ? "allow" : "ask";
    } catch {
      return "ask";
    }
  }

  /** Shows the approval card; `chat` records a run grant, `always` a session grant (or a conversation grant for
   *  external previews — a chat run grant when no conversation set exists), withdrawn/deny → rejected. */
  async ask(req: PermissionRequest, runGrants: GrantBag, tag: PromptTag, signal?: AbortSignal): Promise<PermissionDecision> {
    const { run, conv } = bags(runGrants);
    const cat = categoryOf(req.preview) ?? "OTHER";
    const o = await this.interaction.ask(approvalPrompt(req.tool, req.args, cat), tag, signal);
    const d = o.kind === "answered" ? o.value : "deny";
    if (d === "deny") return { kind: "rejected", reason: "denied by user" };
    if (d === "chat") run.record("chat", cat, req.preview);
    if (d === "always") recordAlways(this.session, run, conv, { group: groupOf(req.preview), cat, preview: req.preview });
    return { kind: "approved" };
  }

  /** Per-run approval function handed to the agent loop as `rt.approve`; `runGrants` defaults to a fresh set.
   *  `convGrants` (conversation grants, D21) covers external writes for the rest of the conversation. */
  gate(runId: string, signal: AbortSignal, runGrants = new Grants(), convGrants?: Grants): ApproveFn {
    return async (call, preview, meta) => {
      const req = { tool: call.name, args: call.arguments, preview };
      if (this.decide(req, runGrants, convGrants) === "allow") return { kind: "approved" };
      return this.ask(req, { run: runGrants, conv: convGrants }, { runId, roleId: meta?.roleId, taskId: meta?.taskId }, signal);
    };
  }
}
