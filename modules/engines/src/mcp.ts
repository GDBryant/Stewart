import http from "node:http";
import { randomBytes } from "node:crypto";
import { STEWART_VERSION, type Json, type ToolCall } from "@stewart/kernel";
import type { ApproveFn } from "@stewart/permissions";
import type { Tool, ToolExecCtx, ToolRegistry } from "@stewart/tools";
import { inspectCall, sanitizeText } from "@stewart/business-policy";

export interface McpHandle {
  url: string;
  token: string;
  close(): Promise<void>;
}

interface Rpc {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const PROTOCOL = "2025-06-18";

function result(id: Rpc["id"], r: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id: id ?? null, result: r });
}

function rpcError(id: Rpc["id"], code: number, message: string): string {
  return JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

function toolError(text: string): string {
  return JSON.stringify({ content: [{ type: "text", text }], isError: true });
}

/** Gated tools go through Stewart's approval gate (the CLI pre-allows every `mcp__stewart__*` name). */
async function gateCall(tool: Tool, call: ToolCall, ctx: McpCtx): Promise<{ preview: Awaited<ReturnType<NonNullable<Tool["preview"]>>> | null; denied?: string }> {
  const preview = (await tool.preview?.(call.arguments)) ?? null;
  if (!tool.requiresApproval) return { preview };
  const d = ctx.signal.aborted ? { kind: "rejected" as const, reason: "cancelled" } : await ctx.approve(call, preview, { roleId: "lead" });
  return d.kind === "approved" ? { preview } : { preview, denied: `rejected: ${d.reason}` };
}

function safeMsg(text: string): string {
  const s = sanitizeText(text);
  return s.status === "uninspectable" ? "error could not be inspected safely" : s.text;
}

async function callTool(reg: ToolRegistry, params: Record<string, unknown> | undefined, ctx: McpCtx): Promise<string> {
  const name = String(params?.name ?? "");
  const args = (params?.arguments ?? {}) as Json;
  const call = { id: `mcp_${name}`, name, arguments: args };
  if (ctx.passwords && inspectCall(args).status !== "clean") return toolError("tool call omitted by business policy: passwords");
  const bad = reg.validate(call);
  if (bad) return toolError(ctx.passwords ? safeMsg(bad) : bad);
  return executeMcpTool(reg.find(name)!, call, ctx);
}

async function executeMcpTool(tool: Tool, call: ToolCall, ctx: McpCtx): Promise<string> {
  try {
    const { preview, denied } = await gateCall(tool, call, ctx);
    if (denied) return toolError(denied);
    const exec: ToolExecCtx = { projectText: ctx.passwords ? sanitizeText : undefined };
    const out = await tool.execute(call.arguments, preview, ctx.signal, exec);
    const raw = typeof out === "string" ? out : out.text;
    const safe = ctx.passwords && !exec.projected ? sanitizeText(raw) : { status: "clean" as const, text: raw, kinds: [] };
    if (safe.status === "uninspectable") return toolError("tool output could not be inspected safely");
    return JSON.stringify({ content: [{ type: "text", text: safe.text }], isError: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return JSON.stringify({ content: [{ type: "text", text: ctx.passwords ? safeMsg(msg) : msg }], isError: true });
  }
}

interface McpCtx {
  signal: AbortSignal;
  approve: ApproveFn;
  passwords: boolean;
}

async function handle(rpc: Rpc, reg: ToolRegistry, ctx: McpCtx): Promise<{ status: number; body?: string }> {
  switch (rpc.method) {
    case "initialize":
      return {
        status: 200,
        body: result(rpc.id, {
          protocolVersion: String(rpc.params?.protocolVersion ?? PROTOCOL),
          capabilities: { tools: {} },
          serverInfo: { name: "stewart", version: STEWART_VERSION },
        }),
      };
    case "notifications/initialized":
      return { status: 202 };
    case "tools/list":
      return { status: 200, body: result(rpc.id, { tools: reg.specs.map((s) => ({ name: s.name, description: s.description, inputSchema: s.parameters })) }) };
    case "tools/call":
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: rpc.id ?? null, result: JSON.parse(await callTool(reg, rpc.params, ctx)) }) };
    default:
      if (rpc.method.startsWith("notifications/")) return { status: 202 };
      return { status: 200, body: rpcError(rpc.id, -32601, `unknown method '${rpc.method}'`) };
  }
}

/**
 * Minimal MCP streamable-HTTP server exposing the turn's Stewart tools to the Claude CLI.
 * Tools with `requiresApproval` are put through `approve` before they run.
 */
export async function startMcp(reg: ToolRegistry, signal: AbortSignal, approve: ApproveFn, passwords = false): Promise<McpHandle> {
  const token = randomBytes(24).toString("base64url");
  const server = http.createServer((req, res) => {
    void (async () => {
      if (req.method !== "POST" || req.url !== "/mcp") return void res.writeHead(404).end();
      if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end();
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      let rpc: Rpc;
      try {
        rpc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        res.writeHead(200, { "content-type": "application/json" });
        return void res.end(rpcError(null, -32700, "parse error"));
      }
      const out = await handle(rpc, reg, { signal, approve, passwords });
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(out.body);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as { port: number }).port;
  const close = () => new Promise<void>((r) => server.close(() => r()));
  signal.addEventListener("abort", () => void close(), { once: true });
  return { url: `http://127.0.0.1:${port}/mcp`, token, close };
}

/** `--mcp-config` value for one stewart server. */
export function mcpConfigArg(url: string, token: string): string {
  return JSON.stringify({ mcpServers: { stewart: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } });
}
