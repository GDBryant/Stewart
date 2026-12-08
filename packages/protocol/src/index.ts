import { z } from "zod";

/** Protocol major version. Bumped on breaking changes; minor skew degrades via capabilities. */
export const PROTOCOL_VERSION = 1;

/** Capabilities a peer advertises at handshake; unknown names are ignored (degraded, not refused). */
export const KNOWN_CAPABILITIES = [
  "stream_events",
  "approvals",
  "diff_preview",
  "diagnostics",
  "images",
] as const;
export type Capability = (typeof KNOWN_CAPABILITIES)[number];

export const helloSchema = z.object({
  protocol: z.number().int(),
  capabilities: z.array(z.string()).default([]),
  client: z.string().optional(),
});
export type Hello = z.infer<typeof helloSchema>;

export const helloResultSchema = z.object({
  protocol: z.number().int(),
  capabilities: z.array(z.string()),
});
export type HelloResult = z.infer<typeof helloResultSchema>;

export const projectIdSchema = z.string().min(1);

// ---- Setup quick-probe (server-owned smoke-test queue) -----------------------

export type SetupProbeState = "queued" | "running" | "green" | "orange" | "red" | "skipped";
export interface SetupProbeItem {
  channel: string;
  model: string;
  state: SetupProbeState;
  reason?: string;
  lastReason?: string;
  attempts?: number;
  waitMs?: number;
  durationMs?: number;
  qualified?: { agent?: boolean; function?: boolean; detail?: string };
}
export type SetupProbeCounts = Record<SetupProbeState, number>;
export interface SetupProbeSnapshot {
  status: "idle" | "running" | "done" | "cancelled";
  runId: number;
  ranking: boolean;
  items: SetupProbeItem[];
  counts: SetupProbeCounts;
  green: { channel: string; model: string }[];
}

// ---- Events: core -> host -> webview ----------------------------------------

const base = { runId: z.string(), taskId: z.string().optional(), roleId: z.string().optional() };

export const runEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run.started"), ...base, title: z.string(), profile: z.string().optional() }),
  z.object({
    kind: z.literal("run.finished"),
    ...base,
    status: z.enum(["done", "failed", "cancelled"]),
    error: z.string().optional(),
    contextAtFailure: z.string().optional(),
    outcome: z
      .object({
        changed: z.array(z.string()),
        verified: z.enum(["command", "files", "none"]),
        command: z.string().optional(),
        tracking: z.literal("unavailable").optional(),
        trackingReason: z.string().optional(),
        baseline: z.string().optional(),
      })
      .optional(),
  }),
  z.object({ kind: z.literal("text_delta"), ...base, seq: z.number(), text: z.string() }),
  z.object({ kind: z.literal("reasoning_delta"), ...base, seq: z.number(), text: z.string() }),
  z.object({ kind: z.literal("terminal_output"), ...base, seq: z.number(), text: z.string() }),
  z.object({ kind: z.literal("task.created"), ...base, title: z.string() }),
  z.object({ kind: z.literal("task.started"), ...base, agentId: z.string().optional() }),
  z.object({ kind: z.literal("task.done"), ...base, summary: z.string() }),
  z.object({ kind: z.literal("task.failed"), ...base, error: z.string() }),
  z.object({ kind: z.literal("task.repair"), ...base, reason: z.string() }),
  z.object({ kind: z.literal("tool.request"), ...base, callId: z.string(), tool: z.string(), args: z.unknown(), category: z.string() }),
  z.object({ kind: z.literal("tool.outcome"), ...base, callId: z.string(), ok: z.boolean(), summary: z.string() }),
  z.object({ kind: z.literal("check.result"), ...base, passed: z.boolean(), evidence: z.array(z.string()) }),
  z.object({
    kind: z.literal("engine.context"),
    ...base,
    engineSessionId: z.string().optional(),
    inputTokens: z.number().optional(),
    windowTokens: z.number().optional(),
    compacted: z.boolean(),
    turnCount: z.number().optional(),
  }),
  z.object({ kind: z.literal("ask_user"), ...base, questionId: z.string(), question: z.string(), options: z.array(z.string()).optional() }),
  z.object({ kind: z.literal("question.withdrawn"), ...base, questionId: z.string() }),
  z.object({ kind: z.literal("approval.request"), ...base, approvalId: z.string(), tool: z.string(), args: z.unknown(), category: z.string() }),
  z.object({ kind: z.literal("plan.approved"), ...base, milestoneCount: z.number() }),
  z.object({ kind: z.literal("milestone.started"), ...base, milestoneId: z.string(), title: z.string() }),
  z.object({ kind: z.literal("milestone.done"), ...base, milestoneId: z.string() }),
  z.object({ kind: z.literal("milestone.failed"), ...base, milestoneId: z.string(), error: z.string() }),
  /** The whole plan settled: every milestone done (drivePlan loop exit). */
  z.object({ kind: z.literal("plan.completed"), ...base }),
  /** The whole plan settled on failure: a milestone failed and none is left pending. */
  z.object({ kind: z.literal("plan.failed"), ...base, error: z.string() }),
  z.object({ kind: z.literal("run.escalated"), ...base, from: z.string(), to: z.string(), reason: z.string() }),
  /** Business policy acted on outgoing content. Never carries the matched text. */
  z.object({
    kind: z.literal("policy.notice"),
    ...base,
    channel: z.string(),
    rule: z.string(),
    action: z.enum(["blocked", "withheld", "redacted", "refused"]),
    where: z.enum(["system", "user", "tool", "assistant"]),
    msgIndex: z.number(),
  }),
  z.object({ kind: z.literal("run.reverted"), ...base, filesRestored: z.array(z.string()) }),
  z.object({
    kind: z.literal("cost.summary"),
    ...base,
    capUsd: z.number(),
    accruedUsd: z.number(),
    overshootUsd: z.number(),
    byRole: z.record(z.string(), z.number()),
    byAgent: z.record(z.string(), z.object({ costUsd: z.number(), inTokens: z.number(), outTokens: z.number() })),
  }),
  z.object({ kind: z.literal("cost.limit_reached"), ...base, capUsd: z.number(), accruedUsd: z.number() }),
  z.object({ kind: z.literal("cost.limit_raised"), ...base, capUsd: z.number() }),
  z.object({ kind: z.literal("setup.event"), projectId: z.string(), event: z.unknown() }),
  /** Local command output (slash commands): rendered as a message, never sent to a model. */
  z.object({ kind: z.literal("chat.local"), ...base, text: z.string() }),
  /** The chat view was reset (/clear): items, tasks, cost, plan and busy state are stale. */
  z.object({ kind: z.literal("chat.cleared"), ...base, sessionId: z.string().optional() }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;
export type RunEventKind = RunEvent["kind"];

/** Prefix marking a transcript user message as mid-run guidance; session writes it, the webview strips it on render. */
export const STEWART_GUIDANCE_MARKER = "<stewart-guidance>";

/** Wire shape of a slash command for discovery (`slash.list`); owned here so hosts and the registry share one type. */
export interface SlashCommandInfo {
  name: string;
  aliases?: string[];
  argHint: string;
  description: string;
}

/** One Atlassian site as shown in Settings → Integrations (never carries a token). */
export interface AtlassianSiteStatus {
  ref: string;
  email: string;
  displayName?: string;
  state: "connected" | "not_authenticated";
  lastChecked?: number;
}

// ---- RPC methods ------------------------------------------------------------

/** Host -> core requests (params). Every method carries projectId. */
export interface CoreRequests {
  hello: { params: Hello; result: HelloResult };
  "chat.send": { params: { projectId: string; text: string; images?: string[]; sessionId?: string }; result: { runId?: string; sessionId?: string } };
  "chat.steer": { params: { projectId: string; runId: string; text: string; images?: string[] }; result: { ok: boolean; reason?: string } };
  "chat.cancel": { params: { projectId: string; runId: string }; result: { ok: true } };
  "chat.resume": { params: { projectId: string; sessionId: string }; result: { runId?: string; ok?: boolean; reason?: string } };
  "chat.revert": { params: { projectId: string; sessionId: string; checkpoint?: string }; result: { ok: boolean; filesRestored?: string[]; reason?: string } };
  "file.diff": { params: { projectId: string; sessionId: string; path: string; baseline: string }; result: { ok: true } };
  "chat.answer": { params: { projectId: string; questionId: string; answer: string }; result: { ok: true } };
  "chat.approve": { params: { projectId: string; approvalId: string; grant: "once" | "chat" | "always" | "deny" }; result: { ok: true } };
  "permissions.bypass": { params: { projectId: string; on?: boolean }; result: { on: boolean } };
  "slash.list": { params: { projectId: string }; result: { commands: SlashCommandInfo[] } };
  "config.get": { params: { projectId: string }; result: { files: Record<string, string | undefined>; summary: unknown; errors: string[]; secrets: Record<string, boolean> } };
  "config.set": { params: { projectId: string; file: string; yaml: string; layer?: "user" | "project" }; result: { ok: true } };
  "channel.test": { params: { projectId: string; channelId: string }; result: { ok: boolean; models?: string[]; error?: string } };
  /** Refresh Agents: model diff decisions, larger-window re-probes, cheap caps refresh and optional re-qualification. */
  "models.refresh": { params: { projectId: string }; result: { ok: boolean; added?: string[]; removed?: string[]; disabledChannels?: string[]; removedChannels?: string[]; unreachable?: string[]; reprobed?: string[]; capsUpdated?: string[]; requalified?: string[]; error?: string } };
  "channel.probe": { params: { projectId: string; channelId: string; model: string; force?: boolean; bench?: boolean }; result: { ok: boolean; caps?: Record<string, unknown>; probedAt?: number; cached?: boolean; catalog?: Record<string, unknown>; error?: string } };
  "setup.recommend": { params: { projectId: string; mode?: "rules" | "ai"; evaluator?: { channel: string; model: string }; evaluatorAny?: boolean; context?: { priorities?: { speed?: number; cost?: number; quality?: number }; typicalWork?: string }; bench?: boolean; excludeChannels?: string[] }; result: unknown };
  "setup.qualify": { params: { projectId: string; channel: string; model: string }; result: { agent?: { passed: boolean; detail?: string }; function?: { passed: boolean; detail?: string } } };
  "setup.probe.start": { params: { projectId: string; candidates?: { channel: string; model: string }[]; evaluator?: { channel: string; model: string }; retry?: boolean }; result: SetupProbeSnapshot };
  "setup.probe.status": { params: { projectId: string }; result: SetupProbeSnapshot };
  "setup.probe.cancel": { params: { projectId: string }; result: SetupProbeSnapshot };
  "setup.probe.retry": { params: { projectId: string }; result: SetupProbeSnapshot };
  "secret.set": { params: { projectId: string; ref: string; value: string }; result: { ok: true } };
  "secret.delete": { params: { projectId: string; ref: string }; result: { ok: true } };
  "setup.session.start": { params: { projectId: string }; result: unknown };
  "setup.session.get": { params: { projectId: string }; result: unknown };
  "setup.session.update": { params: { projectId: string; patch: Record<string, unknown> }; result: unknown };
  "setup.session.advance": { params: { projectId: string }; result: { ok: boolean; error?: string } };
  "setup.session.back": { params: { projectId: string }; result: { ok: boolean } };
  "setup.session.cancel": { params: { projectId: string }; result: { ok: boolean } };
  "setup.session.addChannel": { params: { projectId: string; channel: { id: string; type: string; baseUrl?: string; secretRef?: string; enabled?: boolean }; apiKey?: string }; result: { ok: boolean; error?: string } };
  "setup.session.removeChannel": { params: { projectId: string; id: string }; result: { ok: boolean; error?: string } };
  "setup.review": { params: { projectId: string }; result: unknown };
  "setup.approve": { params: { projectId: string; token: string }; result: { ok: boolean; error?: string } };
  "setup.undo": { params: { projectId: string }; result: { ok: boolean; error?: string } };
  "history.list": { params: { projectId: string }; result: unknown };
  "history.load": { params: { projectId: string; sessionId: string }; result: unknown };
  "history.delete": { params: { projectId: string; sessionId: string }; result: unknown };
  "config.reload": { params: { projectId: string; fromWatcher?: boolean }; result: unknown };
  "skills.save": { params: { projectId: string; id: string; body: string; description?: string }; result: unknown };
  "skills.reset": { params: { projectId: string; id?: string }; result: unknown };
  "roles.reset": { params: { projectId: string; id?: string }; result: unknown };
  "roles.addDefaults": { params: { projectId: string }; result: unknown };
  "roles.assignAgent": { params: { projectId: string; roleId?: string; agentId?: string }; result: unknown };
  "integrations.atlassian.status": { params: { projectId: string }; result: { sites: AtlassianSiteStatus[] } };
  /** `token` or `tokenFrom: "env"` — exactly one; the token itself is never echoed back (D15). */
  "integrations.atlassian.connect": { params: { projectId: string; site: string; email: string; token?: string; tokenFrom?: "env" }; result: { ok: boolean; site?: AtlassianSiteStatus; sites?: AtlassianSiteStatus[]; error?: string } };
  "integrations.atlassian.disconnect": { params: { projectId: string; siteRef: string }; result: { ok: boolean; sites?: AtlassianSiteStatus[]; error?: string } };
  /** Reads the workspace `.env` once per explicit user click; never returns the token, never persists anything (D15). */
  "integrations.atlassian.readEnv": { params: { projectId: string }; result: { found: boolean; site?: string; email?: string; hasToken: boolean; missing?: string[]; error?: string } };
}

/** Core -> host notifications. */
export interface CoreNotifications {
  event: RunEvent;
}

/** Runtime registry: the compiler forces exactly the keys of CoreRequests (a missing or extra method fails to typecheck). */
const METHOD_REGISTRY: { [K in keyof CoreRequests]: true } = {
  hello: true,
  "chat.send": true,
  "chat.steer": true,
  "chat.cancel": true,
  "chat.resume": true,
  "chat.revert": true,
  "file.diff": true,
  "chat.answer": true,
  "chat.approve": true,
  "permissions.bypass": true,
  "slash.list": true,
  "config.get": true,
  "config.set": true,
  "channel.test": true,
  "models.refresh": true,
  "channel.probe": true,
  "setup.recommend": true,
  "setup.qualify": true,
  "setup.probe.start": true,
  "setup.probe.status": true,
  "setup.probe.cancel": true,
  "setup.probe.retry": true,
  "secret.set": true,
  "secret.delete": true,
  "setup.session.start": true,
  "setup.session.get": true,
  "setup.session.update": true,
  "setup.session.advance": true,
  "setup.session.back": true,
  "setup.session.cancel": true,
  "setup.session.addChannel": true,
  "setup.session.removeChannel": true,
  "setup.review": true,
  "setup.approve": true,
  "setup.undo": true,
  "history.list": true,
  "history.load": true,
  "history.delete": true,
  "config.reload": true,
  "skills.save": true,
  "skills.reset": true,
  "roles.reset": true,
  "roles.addDefaults": true,
  "roles.assignAgent": true,
  "integrations.atlassian.status": true,
  "integrations.atlassian.connect": true,
  "integrations.atlassian.disconnect": true,
  "integrations.atlassian.readEnv": true,
};

export const METHODS = Object.keys(METHOD_REGISTRY) as (keyof CoreRequests)[];
export type Method = keyof CoreRequests;

// ---- JSON-RPC framing --------------------------------------------------------

export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  method: z.string(),
  params: z.unknown().optional(),
});
export const jsonRpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() }).optional(),
});
export const jsonRpcNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string(),
  params: z.unknown().optional(),
});
export type JsonRpcRequest = z.infer<typeof jsonRpcRequestSchema>;
export type JsonRpcResponse = z.infer<typeof jsonRpcResponseSchema>;

/** Handshake: decide if peers can talk; returns negotiated capability set or a reason to refuse. */
export function negotiate(local: Hello, remote: Hello): { ok: true; capabilities: string[] } | { ok: false; error: string } {
  if (remote.protocol !== local.protocol) {
    return { ok: false, error: `protocol version mismatch: local ${local.protocol}, remote ${remote.protocol}` };
  }
  const capabilities = remote.capabilities.filter((c): c is Capability => (KNOWN_CAPABILITIES as readonly string[]).includes(c));
  return { ok: true, capabilities };
}
