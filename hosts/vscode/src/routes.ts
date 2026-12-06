import type * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import type { Core } from "@stewart/core";
import type { VsCodeHost } from "./host.js";
import type { RouteMessage } from "./messageDispatcher.js";
import { errorMessage } from "./errorMessage.js";

export const PROJECT_ID = "workspace";
type Api = Pick<typeof import("vscode"), "window" | "workspace" | "Uri">;
type Panel = Pick<vscode.WebviewPanel, "webview">;
type CoreLike = Pick<Core, "dispatch">;
type HostLike = Pick<VsCodeHost, "userConfigDir">;
/** Everything a route handler needs; one object keeps `route` within the parameter limit. */
export type RouteCtx = { core: CoreLike; host: HostLike; panel: Panel; api: Api };
type Handler = (ctx: RouteCtx, m: RouteMessage) => Promise<void>;

async function dispatchAndReply(ctx: RouteCtx, method: string, params: unknown, reply: Record<string, unknown>): Promise<void> {
  const r = await ctx.core.dispatch(method, params);
  await ctx.panel.webview.postMessage({ ...reply, ...(r as object) });
}

const setupSession: Handler = (ctx, m) => dispatchAndReply(ctx, m.type, { ...m, projectId: PROJECT_ID }, { type: "setup.session.result" });
const setupProbe: Handler = (ctx, m) => dispatchAndReply(ctx, m.type, { ...m, projectId: PROJECT_ID }, { type: "setup.probe.result" });
const setupStaged: Handler = (ctx, m) => dispatchAndReply(ctx, m.type, { ...m, projectId: PROJECT_ID }, { type: `${m.type}.result` });

const ROUTES: Record<string, Handler> = {
  ready: async (ctx) => {
    await ctx.core.dispatch("hello", { protocol: 1, capabilities: ["stream_events", "approvals", "diff_preview", "diagnostics", "images"] });
    await ctx.panel.webview.postMessage({ type: "ready" });
  },
  "config.get": (ctx) => dispatchAndReply(ctx, "config.get", { projectId: PROJECT_ID }, { type: "config" }),
  "config.set": async (ctx, m) => {
    await ctx.core.dispatch("config.set", { ...m, projectId: PROJECT_ID });
    await dispatchAndReply(ctx, "config.get", { projectId: PROJECT_ID }, { type: "config" });
  },
  "channel.test": (ctx, m) =>
    dispatchAndReply(ctx, "channel.test", { projectId: PROJECT_ID, channelId: m.channelId }, { type: "channel.test.result", channelId: m.channelId }),
  "models.refresh": setupStaged,
  "channel.probe": (ctx, m) =>
    dispatchAndReply(
      ctx,
      "channel.probe",
      { projectId: PROJECT_ID, channelId: m.channelId, model: m.model, force: m.force, bench: m.bench },
      { type: "channel.probe.result", channelId: m.channelId, model: m.model },
    ),
  "permissions.bypass": (ctx, m) =>
    dispatchAndReply(ctx, "permissions.bypass", { projectId: PROJECT_ID, on: m.on }, { type: "permissions.bypass.result" }),
  "chat.send": (ctx, m) => dispatchAndReply(ctx, "chat.send", { ...m, projectId: PROJECT_ID }, { type: "chat.send.result", ok: true }),
  "chat.steer": (ctx, m) => dispatchAndReply(ctx, "chat.steer", { ...m, projectId: PROJECT_ID }, { type: "chat.steer.result" }),
  "chat.resume": (ctx, m) => dispatchAndReply(ctx, "chat.resume", { projectId: PROJECT_ID, sessionId: m.sessionId }, { type: "chat.resume.result" }),
  "chat.revert": (ctx, m) =>
    dispatchAndReply(ctx, "chat.revert", { projectId: PROJECT_ID, sessionId: m.sessionId, checkpoint: m.checkpoint }, { type: "chat.revert.result" }),
  "history.list": (ctx) => dispatchAndReply(ctx, "history.list", { projectId: PROJECT_ID }, { type: "history.sessions" }),
  "slash.list": (ctx) => dispatchAndReply(ctx, "slash.list", { projectId: PROJECT_ID }, { type: "slash.commands" }),
  "history.load": (ctx, m) =>
    dispatchAndReply(ctx, "history.load", { projectId: PROJECT_ID, sessionId: m.sessionId }, { type: "history.messages", sessionId: m.sessionId }),
  "history.delete": async (ctx, m) => {
    await ctx.core.dispatch("history.delete", { projectId: PROJECT_ID, sessionId: m.sessionId });
    await dispatchAndReply(ctx, "history.list", { projectId: PROJECT_ID }, { type: "history.sessions" });
  },
  "setup.recommend": (ctx, m) =>
    dispatchAndReply(
      ctx,
      "setup.recommend",
      { projectId: PROJECT_ID, mode: m.mode, evaluator: m.evaluator, context: m.context, bench: m.bench, excludeChannels: m.excludeChannels },
      { type: "setup.recommend.result" },
    ),
  "setup.session.start": setupSession,
  "setup.session.get": setupSession,
  "setup.session.update": setupSession,
  "setup.session.advance": setupSession,
  "setup.session.back": setupSession,
  "setup.session.cancel": setupSession,
  "setup.session.addChannel": setupStaged,
  "setup.session.removeChannel": setupStaged,
  "setup.probe.start": setupProbe,
  "setup.probe.status": setupProbe,
  "setup.probe.cancel": setupProbe,
  "setup.probe.retry": setupProbe,
  "setup.review": setupStaged,
  "setup.approve": setupStaged,
  "setup.undo": setupStaged,
  "integrations.atlassian.status": setupStaged,
  "integrations.atlassian.connect": setupStaged,
  "integrations.atlassian.disconnect": setupStaged,
  "integrations.atlassian.readEnv": setupStaged,
  "skills.open": async (ctx, m) => {
    const file = path.join(await ctx.host.userConfigDir(), "skills", `${String(m.id)}.md`);
    try {
      await fs.access(file);
    } catch {
      const r = (await ctx.core.dispatch("config.get", { projectId: PROJECT_ID })) as {
        summary: { skills: { id: string; body: string; description: string }[] };
      };
      const s = r.summary.skills.find((x) => x.id === m.id);
      if (!s) throw new Error(`unknown skill: ${String(m.id)}`);
      await ctx.core.dispatch("skills.save", { projectId: PROJECT_ID, id: m.id, body: s.body, description: s.description });
    }
    const doc = await ctx.api.workspace.openTextDocument(ctx.api.Uri.file(file));
    await ctx.api.window.showTextDocument(doc, { preview: false });
  },
};

/** Per-route error replies; routes absent here get the generic `{ type: "error" }`. */
const ERROR_REPLY: Record<string, (message: string) => Record<string, unknown>> = {
  "models.refresh": (error) => ({ type: "models.refresh.result", ok: false, error }),
  "chat.send": (error) => ({ type: "chat.send.result", ok: false, error }),
  "chat.steer": (error) => ({ type: "chat.steer.result", ok: false, reason: error }),
  "integrations.atlassian.connect": (error) => ({ type: "integrations.atlassian.connect.result", ok: false, error }),
  "integrations.atlassian.disconnect": (error) => ({ type: "integrations.atlassian.disconnect.result", ok: false, error }),
};

const fallback: Handler = async (ctx, m) => {
  await ctx.core.dispatch(m.type, { ...m, projectId: PROJECT_ID });
};

export async function route(ctx: RouteCtx, m: RouteMessage): Promise<void> {
  try {
    const handler = Object.hasOwn(ROUTES, m.type) ? ROUTES[m.type] : fallback;
    await handler(ctx, m);
  } catch (e) {
    const message = errorMessage(e);
    await ctx.panel.webview.postMessage(Object.hasOwn(ERROR_REPLY, m.type) ? ERROR_REPLY[m.type](message) : { type: "error", message });
  }
}
