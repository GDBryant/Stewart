import { spawn, type ChildProcess } from "node:child_process";
import { withShellEnv, withStartRetry, type ProcessHandle, type ProcessPort } from "@stewart/core";

/** SIGKILL the child's process group (POSIX); never signals our own group when pid is unset. */
export function killChildTree(child: Pick<ChildProcess, "pid" | "kill">, platform: string = process.platform, killFn: typeof process.kill = process.kill): void {
  const pid = child.pid;
  if (!pid || platform === "win32") {
    child.kill("SIGKILL");
    return;
  }
  try {
    killFn(-pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL"); // ESRCH or EPERM: fall back to the direct child
  }
}

function rawRun(argv: string[], opts: { cwd: string; env?: Record<string, string>; onData(d: string): void }): ProcessHandle {
  const child: ChildProcess = spawn(argv[0], argv.slice(1), {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32", // own process group so killTree never targets the host's
  });
  child.stdout?.on("data", (d) => opts.onData(String(d)));
  child.stderr?.on("data", (d) => opts.onData(String(d)));
  let settled = false;
  const done = new Promise<{ code: number; cause?: string }>((res) => {
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      res(code !== null ? { code } : signal ? { code: -1, cause: `killed by signal ${signal}` } : { code: -1 });
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      opts.onData(`cannot start ${argv[0]}: ${e.message}\n`);
      res({ code: -1, cause: `cannot start ${argv[0]}: ${e.message}` });
    });
  });
  return {
    cancel: () => child.kill("SIGTERM"),
    killTree: async () => killChildTree(child),
    done,
  };
}

/** Host proc.run: no inherited stdin; one retry on Windows start failure; spawn errors report a cause. */
export const procRun: ProcessPort["proc"]["run"] = withShellEnv(withStartRetry(rawRun));
