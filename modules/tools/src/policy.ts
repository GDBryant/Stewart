import { posix } from "node:path";
import { matchGlob } from "@stewart/kernel";
import type { RoleDef } from "@stewart/config";
import type { ToolPreview } from "@stewart/permissions";
import { deniedDirReason } from "./projectPaths.js";
import { splitShellPrograms } from "@stewart/permissions";

/** File-writing tools whose `path` arg is checked against role writePaths. */
export const PATH_TOOLS = new Set(["WriteFile", "EditFile", "ApplyPatch", "GenerateImage"]);

const READONLY_PROGRAMS = new Set([
  "ls", "cat", "head", "tail", "wc", "stat", "file", "find", "grep", "rg", "git",
  "pwd", "which", "echo", "uname", "printenv", "diff", "du", "df",
  "sort", "uniq", "cut", "tr", "basename", "dirname", "date", "tree",
  "true", "false",
]);
const GIT_READONLY_SUBCOMMANDS = new Set([
  "status", "log", "diff", "show", "branch", "rev-parse", "ls-files", "blame", "describe",
]);
const HARMLESS_REDIRECTS = /(?:2>&1|(?:2|&)?>\s*\/dev\/null)(?=\s|$|[|;&])/g;
const VERSION_PROBE = /^\s*([A-Za-z0-9_.+-]+)\s+(--version|-v)\s*$/;
const SHORT_VERSION_PROGRAMS = new Set(["node", "npm", "pnpm", "yarn", "npx", "git", "tsc", "docker"]);
const TEST_RUNNER = /\b(vitest|jest|pytest|mocha)\b|\b(pnpm|npm|yarn|npx|gradlew?)\b.*\btest/;
const WRITE_FLAGS: Record<string, RegExp> = {
  sort: /^(-[A-Za-z]*o|--output)/,
  tree: /^-o/,
  date: /^(-s|--set)/,
  find: /^-(delete|exec|execdir|ok|okdir|fls|fprint\w*)$/,
  git: /^--output(=|$)/,
  rg: /^(--pre|--hostname-bin)/,
};
const GIT_BRANCH_READONLY = new Set(["-a", "-r", "-v", "-vv", "--all", "--remotes", "--verbose", "--list", "--show-current"]);

function isVersionProbe(seg: string): boolean {
  const m = VERSION_PROBE.exec(seg);
  return m !== null && (m[2] === "--version" || SHORT_VERSION_PROGRAMS.has(m[1]));
}

/** `cd <one arg>` changes nothing the following read-only programs cannot also reach. */
const CD_SEGMENT = /^\s*cd\s+[^\s;&|<>`$()'"\\]+\s*$/;
/** `sed -n 'START[,END]p' [files]` only prints; any other sed form can write. */
const SED_PRINT = /^\s*sed\s+-n\s+(['"]?)\d+(,\d+)?p\1(\s+[^\s\-'"\\;&|<>`$()][^\s'"\\;&|<>`$()]*)*\s*$/;

function isSafeSegment(seg: string): boolean {
  return isVersionProbe(seg) || CD_SEGMENT.test(seg) || SED_PRINT.test(seg);
}

function dropSafeSegments(command: string): string | null {
  const parts = command.split(/(\|\||&&|[|;&\n])/);
  const keep: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    if (!seg.trim()) continue;
    if (isVersionProbe(seg) && parts[i - 1] === "|") {
      keep.push(seg);
      continue;
    }
    if (isSafeSegment(seg)) continue;
    keep.push(seg);
  }
  return keep.length ? keep.join(";") : null;
}

function gitSubcommandIndex(words: string[]): number {
  for (let i = 1; i < words.length; i++) {
    if (words[i] === "-C") i++;
    else if (words[i] !== "--no-pager" && !words[i].startsWith("-")) return i;
  }
  return -1;
}

function checkGitSegment(words: string[], command: string, fail: (what: string) => never): void {
  const at = gitSubcommandIndex(words);
  const sub = at < 0 ? undefined : words[at];
  if (!sub || !GIT_READONLY_SUBCOMMANDS.has(sub)) fail(`git subcommand '${sub ?? ""}'`);
  if (sub === "branch" && !words.slice(at + 1).every((w) => GIT_BRANCH_READONLY.has(w))) fail(`command '${command}'`);
}

function checkReadOnlySegment(seg: string, command: string, fail: (what: string) => never): void {
  const words = seg.trim().split(/\s+/).filter(Boolean);
  if (words[0] === "git") checkGitSegment(words, command, fail);
  const prog = words[0]?.split(/[\\/]/).pop() ?? "";
  const flag = WRITE_FLAGS[prog];
  if (flag && words.some((w) => flag.test(w))) fail(`command '${command}'`);
  if (prog === "uniq" && words.slice(1).filter((w) => !w.startsWith("-")).length > 1) fail(`command '${command}'`);
}

export function checkReadOnlyCommand(command: string, roleId: string): void {
  const fail = (what: string): never => {
    const hint = what.startsWith("command ") && TEST_RUNNER.test(command) ? "; test runners write caches: delegate to tester" : "";
    throw new Error(`${what} is not allowed for read-only role ${roleId}${hint}`);
  };
  const stripped = command.replace(HARMLESS_REDIRECTS, "");
  if (/[><]/.test(stripped)) fail(`command '${command}'`);
  const rest = dropSafeSegments(stripped);
  if (rest === null) return;
  const progs = splitShellPrograms(rest);
  if (!progs || !progs.every((p) => READONLY_PROGRAMS.has(p))) fail(`command '${command}'`);
  for (const seg of rest.split(/[|;&\n]+/)) checkReadOnlySegment(seg, command, fail);
}

/** True when the role's tool list has entries but no write tools. */
export function roleIsReadOnly(role: RoleDef): boolean {
  return role.tools.length > 0 && !role.tools.some((t) => PATH_TOOLS.has(t));
}


/** One action the role policy judges: a file write, a shell command, or anything else. */
export type Action = { kind: "write"; path: string } | { kind: "command"; command: string } | { kind: "other" };
export type Decision = { allow: true } | { allow: false; reason: string };

/** The action a tool preview describes. */
export function actionOf(preview: ToolPreview | null): Action {
  if (preview?.kind === "file") return { kind: "write", path: preview.path };
  if (preview?.kind === "command") return { kind: "command", command: preview.command };
  if (preview?.kind === "other" && preview.path) return { kind: "write", path: preview.path };
  return { kind: "other" };
}

function denyWrite(role: RoleDef, path: string): string | null {
  const norm = posix.normalize(path.replace(/\\/g, "/"));
  if (norm.startsWith("/") || norm === ".." || norm.startsWith("../")) return `path '${path}' is outside the project`;
  const denied = deniedDirReason(norm);
  if (denied) return denied;
  if (roleIsReadOnly(role)) return `read-only role '${role.id}' cannot edit files`;
  if (role.writePaths.length && !role.writePaths.some((g) => matchGlob(g, norm))) return `path '${path}' is outside this role's writePaths`;
  return null;
}

function denyCommand(role: RoleDef, command: string): string | null {
  if (role.tools.length && !role.tools.includes("RunTerminal")) return `role '${role.id}' has no RunTerminal tool`;
  if (!roleIsReadOnly(role)) return null;
  try {
    checkReadOnlyCommand(command, role.id);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** The one role-policy decision: every rule about what a role may do lives here. */
export function decide(role: RoleDef, action: Action): Decision {
  const reason =
    action.kind === "write" ? denyWrite(role, action.path) : action.kind === "command" ? denyCommand(role, action.command) : null;
  return reason ? { allow: false, reason } : { allow: true };
}
