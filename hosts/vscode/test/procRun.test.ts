import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { killChildTree, procRun } from "../src/procRun.js";

beforeAll(() => {
  const script = join(mkdtempSync(join(tmpdir(), "stewart-shell-")), "sh");
  writeFileSync(script, "#!/bin/sh\nprintf '__STEWART_ENV__STEWART_TESTVAR=fromshell\\0'\n");
  chmodSync(script, 0o755);
  process.env.SHELL = script;
});

describe("procRun", () => {
  it("gives the child no readable stdin (immediate EOF)", async () => {
    let out = "";
    const proc = procRun([process.execPath, "-e", "process.stdin.on('data',()=>process.exit(1));process.stdin.on('end',()=>console.log('eof'))"], {
      cwd: "/",
      onData: (d) => (out += d),
    });
    const { code } = await proc.done;
    expect(code).toBe(0);
    expect(out).toContain("eof");
  });

  it("reports a cause and code -1 when the binary does not exist", async () => {
    let out = "";
    const proc = procRun(["stewart-no-such-binary-xyz"], { cwd: "/", onData: (d) => (out += d) });
    const { code, cause } = await proc.done;
    expect(code).toBe(-1);
    expect(cause).toContain("cannot start stewart-no-such-binary-xyz:");
    expect(out).toContain("cannot start stewart-no-such-binary-xyz:");
  });

  it("names the signal when a process is killed", async () => {
    const proc = procRun([process.execPath, "-e", "process.kill(process.pid,'SIGKILL')"], { cwd: "/", onData: () => {} });
    expect(await proc.done).toEqual({ code: -1, cause: "killed by signal SIGKILL" });
  });

  it("runs a real process and resolves its exit code", async () => {
    const proc = procRun([process.execPath, "-e", "console.log('ok')"], { cwd: "/", onData: () => {} });
    expect(await proc.done).toEqual({ code: 0 });
  });

  it("passes the resolved login-shell env to the command", async () => {
    let out = "";
    const proc = procRun([process.execPath, "-e", "console.log(process.env.STEWART_TESTVAR ?? 'missing')"], {
      cwd: "/",
      onData: (d) => (out += d),
    });
    expect(await proc.done).toEqual({ code: 0 });
    expect(out).toContain("fromshell");
  });
});

describe("killChildTree", () => {
  it("never signals a process group when pid is unset", () => {
    const kill = vi.fn();
    const killFn = vi.fn();
    killChildTree({ pid: undefined, kill }, "linux", killFn as never);
    expect(killFn).not.toHaveBeenCalled();
    expect(kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("kills the negative pid group on POSIX", () => {
    const kill = vi.fn();
    const killFn = vi.fn();
    killChildTree({ pid: 42, kill }, "linux", killFn as never);
    expect(killFn).toHaveBeenCalledWith(-42, "SIGKILL");
    expect(kill).not.toHaveBeenCalled();
  });

  it("falls back to child.kill when the group kill throws", () => {
    const kill = vi.fn();
    killChildTree({ pid: 42, kill }, "linux", (() => { throw new Error("ESRCH"); }) as never);
    expect(kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("uses child.kill on Windows", () => {
    const kill = vi.fn();
    const killFn = vi.fn();
    killChildTree({ pid: 42, kill }, "win32", killFn as never);
    expect(killFn).not.toHaveBeenCalled();
    expect(kill).toHaveBeenCalledWith("SIGKILL");
  });
});

describe("procRun output tail", () => {
  it("delivers all output before done resolves", async () => {
    let out = "";
    const proc = procRun([process.execPath, "-e", "process.stdout.write('x'.repeat(200000))"], { cwd: "/", onData: (d) => (out += d) });
    await proc.done;
    expect(out.length).toBe(200000);
  });

  it("resolves within the grace period when a backgrounded grandchild holds the pipes", async () => {
    let out = "";
    const proc = procRun(["/bin/sh", "-c", "sleep 30 & echo hi"], { cwd: "/", onData: (d) => (out += d) });
    const r = await proc.done;
    expect(r.code).toBe(0);
    expect(out).toContain("hi");
    await proc.killTree();
  }, 8000);

  it("killTree kills a detached child and its group", async () => {
    let out = "";
    const proc = procRun([process.execPath, "-e", "console.log('up');setInterval(()=>{},1000)"], { cwd: "/", onData: (d) => (out += d) });
    await new Promise<void>((r) => { const t = setInterval(() => { if (out.includes("up")) { clearInterval(t); r(); } }, 20); });
    await proc.killTree();
    expect((await proc.done).cause).toContain("SIGKILL");
  });
});
