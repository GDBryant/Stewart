import { splitShellPrograms } from "./shell.js";
import type { ToolPreview } from "./preview.js";

export type GrantScope = "chat" | "always";
export type GrantDecision = "once" | "chat" | "always" | "deny";

export interface AuditEntry {
  decision: GrantDecision | "auto";
  category: string;
  target: string;
}

export function isScratchPath(p: string): boolean {
  const norm = p.replace(/\\/g, "/").replace(/^\.?\//, "");
  return norm === "scratch" || norm.startsWith("scratch/") || norm === ".stewart/scratch" || norm.startsWith(".stewart/scratch/");
}

/**
 * Per-run (chat scope) and per-session (always scope) grants. Program grants
 * cover a command only when every program it launches is granted.
 */
/** Audit target string for a grant record. */
function auditTarget(category: string, preview: ToolPreview | null): string {
  if (preview?.kind === "file") return preview.path;
  if (preview?.kind === "command") return preview.command;
  if (preview?.kind === "other" && preview.path) return preview.path;
  return category;
}

export class Grants {
  private chatCats = new Set<string>();
  private chatProgs = new Set<string>();
  private alwaysCats = new Set<string>();
  private alwaysProgs = new Set<string>();
  /** D21: always grants on an external group (e.g. "ATLASSIAN") — cover any external preview of that group, never sibling categories. */
  private alwaysGroups = new Set<string>();
  readonly audit: AuditEntry[] = [];

  isGranted(category: string, preview: ToolPreview | null): boolean {
    if (preview?.kind === "file" && isScratchPath(preview.path)) {
      this.audit.push({ decision: "auto", category, target: preview.path });
      return true;
    }
    if (this.chatCats.has(category) || this.alwaysCats.has(category)) return true;
    if (preview?.kind === "command") {
      const progs = splitShellPrograms(preview.command);
      if (progs != null && progs.every((p) => this.chatProgs.has(p) || this.alwaysProgs.has(p))) return true;
    }
    const group = preview?.kind === "other" ? preview.external?.group : undefined;
    return group !== undefined && this.alwaysGroups.has(group);
  }

  record(scope: GrantScope, category: string, preview: ToolPreview | null): void {
    this.audit.push({ decision: scope, category, target: auditTarget(category, preview) });
    if (preview?.kind === "command") {
      const ps = splitShellPrograms(preview.command);
      if (ps != null) {
        const progs = scope === "chat" ? this.chatProgs : this.alwaysProgs;
        for (const p of ps) progs.add(p);
        return;
      }
    }
    // D21: "always" on an external write grants the group (any preview of that group), not the per-issue category.
    const group = preview?.kind === "other" ? preview.external?.group : undefined;
    if (scope === "always" && group !== undefined) {
      this.alwaysGroups.add(group);
      return;
    }
    (scope === "chat" ? this.chatCats : this.alwaysCats).add(category);
  }

  revoke(scope?: GrantScope, category?: string): void {
    if (!scope || scope === "chat") {
      if (category) this.chatCats.delete(category);
      else {
        this.chatCats.clear();
        this.chatProgs.clear();
      }
    }
    if (!scope || scope === "always") {
      if (category) this.alwaysCats.delete(category);
      else {
        this.alwaysCats.clear();
        this.alwaysProgs.clear();
      }
    }
  }
}
