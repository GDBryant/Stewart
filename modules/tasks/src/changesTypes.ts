import type { HostPort } from "@stewart/kernel";

export type Host = Pick<HostPort, "files" | "proc">;

export interface CpPaths {
  cwd: string;
  stateDir: string;
  sessionId: string;
  /** Per-git-op bound before killTree (default 120 s). */
  gitTimeoutMs?: number;
}

/** One recorded state of the worktree: a git checkpoint commit or a content manifest. */
export interface Baseline {
  id: string;
  kind: "git" | "manifest" | "unavailable";
  reason?: string;
}

/** The one owner of "what changed on disk": checks, run outcome, checkpoints and revert all go through it. */
export interface ChangeTracker {
  begin(label: string): Promise<Baseline>;
  /** Re-derive a stored baseline id (kind comes from whether the project is git). */
  baseline(id: string): Promise<Baseline>;
  /** Project-relative paths that differ from the baseline (added, modified, deleted); undefined when unavailable. */
  diff(b: Baseline): Promise<string[] | undefined>;
  /** Content of `path` as recorded at the baseline; undefined when absent there (added file) or unreadable. */
  read(b: Baseline, path: string): Promise<string | undefined>;
  restore(b: Baseline): Promise<{ restored: string[]; deleted: string[] }>;
  /** Remove all tracker state for the session: checkpoint dir, temp index, and the git ref. Best-effort. */
  dispose(): Promise<void>;
}

export const UNAVAILABLE = (reason: string): Baseline => ({ id: "", kind: "unavailable", reason });

export interface Ctx {
  host: Host;
  p: CpPaths;
  indexFile: string;
  indexEnv: Record<string, string>;
  ignored: (f: string) => boolean;
  dir: string;
  blobs: string;
  isGit: () => Promise<boolean>;
  git: (argv: string[], env?: Record<string, string>) => Promise<{ code: number; cause?: string; out: string }>;
}
