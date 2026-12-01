import type { TextFormat } from "@stewart/kernel";
import { isSourceFile } from "@stewart/code-health";
import type { ToolExecCtx } from "./types.js";

const FORMAT_BY_EXT: Record<string, TextFormat> = { env: "env", yaml: "yaml", yml: "yaml", json: "json", properties: "properties", ini: "ini" };

/** Fixed failure text for content the request-scoped projector could not inspect; never carries paths or matches. */
export const UNINSPECTABLE_MESSAGE = "file content could not be inspected safely";

export class UninspectableError extends Error {
  constructor() {
    super(UNINSPECTABLE_MESSAGE);
    this.name = "UninspectableError";
  }
}

export function formatForPath(path: string): TextFormat {
  const base = path.split("/").pop() ?? path;
  if (base === ".env" || base.startsWith(".env.")) return "env";
  const ext = base.includes(".") ? base.split(".").pop()?.toLowerCase() ?? "" : "";
  return FORMAT_BY_EXT[ext] ?? (isSourceFile(path, { includeTests: true }) ? "source" : "unknown");
}

/** Projects the whole file once, before any line selection, so multi-line context such as key blocks is seen. */
export function projectFileText(content: string, path: string, ctx?: ToolExecCtx): string {
  if (!ctx?.projectText) return content;
  ctx.projected = true;
  const out = ctx.projectText(content, formatForPath(path));
  if (out.status === "uninspectable") throw new UninspectableError();
  return out.text;
}

/** Projects an agent-facing label (e.g. the file path in a match row). */
export function projectLabel(label: string, ctx?: ToolExecCtx): string {
  if (!ctx?.projectText) return label;
  ctx.projected = true;
  const out = ctx.projectText(label, "unknown");
  if (out.status === "uninspectable") throw new UninspectableError();
  return out.text;
}

export function isBinary(text: string): boolean {
  return text.slice(0, 8192).includes("\0");
}

export function contentLines(content: string): string[] {
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}
