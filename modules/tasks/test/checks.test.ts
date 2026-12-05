import { describe, expect, it } from "vitest";
import { fakeHost } from "@stewart/kernel";
import { declaredCheck, evidenceText, failureText, runCheck, type CheckInput, type CheckResult, type RunCheckArgs } from "../src/api.js";

const baseInput = (over: Partial<CheckInput> = {}): CheckInput => ({ reply: "done", writes: [], changed: [], ...over });
const details = (r: CheckResult) => evidenceText(r.evidence);
const code = (r: CheckResult, c: string) => r.evidence.find((e) => e.code === c);

describe("runCheck writes rule", () => {
  it("fails a write whose last record is a failure and the tracker reports no change", async () => {
    const { host } = fakeHost();
    const input = baseInput({ writes: [{ path: "a.ts", ok: false, message: "no match" }] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "write_failed")?.detail).toBe("write to a.ts failed: no match");
  });
  it("uses 'unknown' when the failure carries no message", async () => {
    const { host } = fakeHost();
    const input = baseInput({ writes: [{ path: "a.ts", ok: false }] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(details(r)).toContain("write to a.ts failed: unknown");
  });
  it("passes a write that failed then succeeded", async () => {
    const { host } = fakeHost({ "a.ts": "x" });
    const input = baseInput({
      writes: [
        { path: "a.ts", ok: false, message: "no match" },
        { path: "a.ts", ok: true },
      ],
      changed: ["a.ts"],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
  });
  it("forgives a failed write the tracker reports as changed anyway", async () => {
    const { host } = fakeHost({ "a.ts": "x" });
    const input = baseInput({ writes: [{ path: "a.ts", ok: false }], changed: ["a.ts"] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
  });
  it("fails a failed write when tracking is unavailable", async () => {
    const { host } = fakeHost({ "a.ts": "x" });
    const input = baseInput({ writes: [{ path: "a.ts", ok: false }], changed: undefined });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "write_failed")?.ok).toBe(false);
  });
  it("clears a failed write to a mistyped path corrected by a later successful write", async () => {
    const { host } = fakeHost({ "right.ts": "x" });
    const input = baseInput({
      writes: [
        { path: "code/sql_updates/2026--name)", ok: false, message: "file not found" },
        { path: "right.ts", ok: true },
      ],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(code(r, "write_failed")).toBeUndefined();
    expect(r.passed).toBe(true);
  });
  it("still fails a mistyped path when no later write succeeded", async () => {
    const { host } = fakeHost();
    const input = baseInput({ writes: [{ path: "nope/typo.ts", ok: false, message: "file not found" }] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(code(r, "write_failed")?.detail).toContain("nope/typo.ts");
  });
  it("still fails a failed write to a path that exists, even with a later success elsewhere", async () => {
    const { host } = fakeHost({ "a.ts": "x", "b.ts": "y" });
    const input = baseInput({
      writes: [
        { path: "a.ts", ok: false, message: "no match" },
        { path: "b.ts", ok: true },
      ],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(code(r, "write_failed")?.detail).toBe("write to a.ts failed: no match");
  });
  it("clears a mistyped path even when tracking is unavailable", async () => {
    const { host } = fakeHost({ "right.ts": "x" });
    const input = baseInput({
      writes: [
        { path: "gone/typo.ts", ok: false, message: "file not found" },
        { path: "right.ts", ok: true },
      ],
      changed: undefined,
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(code(r, "write_failed")).toBeUndefined();
  });
  it("treats an absolute path and its relative form as the same file", async () => {
    const { host } = fakeHost({ "docs/plan.md": "x" });
    const input = baseInput({
      writes: [
        { path: "/p/docs/plan.md", ok: false, message: "path is outside the project" },
        { path: "docs/plan.md", ok: true },
      ],
      changed: ["docs/plan.md"],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
    expect(code(r, "write_failed")).toBeUndefined();
  });
  it("treats an absolute and a relative spelling as the same file even when tracking is unavailable", async () => {
    const { host } = fakeHost({ "docs/plan.md": "x" });
    const input = baseInput({
      writes: [
        { path: "/p/docs/plan.md", ok: false, message: "path is outside the project" },
        { path: "docs/plan.md", ok: true },
      ],
      changed: undefined,
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
  });
  it("matches backslash and slash spellings of the same file", async () => {
    const { host } = fakeHost({ "a.ts": "x" });
    const input = baseInput({
      writes: [
        { path: "/p\\a.ts", ok: false, message: "no match" },
        { path: "a.ts", ok: true },
      ],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
    expect(code(r, "write_failed")).toBeUndefined();
  });
  it("still fails a failed absolute-path write when nothing fixed it", async () => {
    const { host } = fakeHost();
    const input = baseInput({ writes: [{ path: "/p/a.ts", ok: false, message: "outside the project" }] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "write_failed")?.detail).toBe("write to /p/a.ts failed: outside the project");
  });
  it("forgives a failed absolute write to a missing file corrected by a later successful write", async () => {
    const { host } = fakeHost({ "right.ts": "x" });
    const input = baseInput({
      writes: [
        { path: "/p/gone.ts", ok: false, message: "file not found" },
        { path: "right.ts", ok: true },
      ],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(code(r, "write_failed")).toBeUndefined();
    expect(r.passed).toBe(true);
  });
  it("still fails a failed absolute write to an existing file not fixed by a later write elsewhere", async () => {
    const { host } = fakeHost({ "a.ts": "x", "b.ts": "y" });
    const input = baseInput({
      writes: [
        { path: "/p/a.ts", ok: false, message: "no match" },
        { path: "b.ts", ok: true },
      ],
    });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(code(r, "write_failed")?.detail).toBe("write to /p/a.ts failed: no match");
  });
});

describe("runCheck files rule", () => {
  it("fails when a required file is missing", async () => {
    const { host } = fakeHost();
    const r = await runCheck({ check: { files: ["nope.ts"] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "file_missing")?.detail).toBe("missing: nope.ts");
  });
  it("passes and lists declared files that read back", async () => {
    const { host } = fakeHost({ "src/a.ts": "content" });
    const r = await runCheck({ check: { files: ["src/a.ts"] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(true);
    expect(details(r)).toContain("changed: src/a.ts");
  });
  it("does not require changed or written files implicitly", async () => {
    const { host } = fakeHost();
    const input = baseInput({ changed: ["ghost.ts"], writes: [{ path: "ghost.ts", ok: true }] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
    expect(code(r, "file_missing")).toBeUndefined();
    expect(code(r, "file_present")).toBeUndefined();
  });
});

describe("runCheck command rule", () => {
  it("passes on exit 0", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler((_argv, onData) => {
      onData("all good\n");
      return { code: 0 };
    });
    const r = await runCheck({ check: { commands: [["pnpm", "test"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(true);
    expect(code(r, "command_ok")?.detail).toBe("command ok: pnpm test");
  });
  it("passes a command whose argv contains ' exited ' or ' timed out '", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler(() => ({ code: 0 }));
    for (const argv of [
      ["echo", "it exited 1 earlier"],
      ["echo", "it timed out before"],
    ]) {
      const r = await runCheck({ check: { commands: [argv] }, input: baseInput(), host, cwd: "/p" });
      expect(r.passed, argv.join(" ")).toBe(true);
      expect(code(r, "command_ok")?.ok).toBe(true);
    }
  });
  it("fails on non-zero exit with output tail", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler((_argv, onData) => {
      onData("boom output");
      return { code: 3 };
    });
    const r = await runCheck({ check: { commands: [["pnpm", "test"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_failed")?.detail).toBe("pnpm test exited 3: boom output");
  });
  it("appends the cause for a Windows start failure", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler(() => ({ code: -1073741502 }));
    const r = await runCheck({ check: { commands: [["pnpm", "test"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_failed")?.detail).toBe("pnpm test exited -1073741502 (process failed to start (Windows 0xC0000142, DLL initialisation failed)): ");
  });
  it("prefers a cause reported by the handle over the table", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler(() => ({ code: -1, cause: "cannot start pnpm: ENOENT" }));
    const r = await runCheck({ check: { commands: [["pnpm", "test"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_unavailable")?.detail).toBe("check could not run (environment): pnpm test exited -1 (cannot start pnpm: ENOENT): ");
  });
  it("runs commands in order and stops at the first failure", async () => {
    const { host, procs, setProcHandler } = fakeHost();
    setProcHandler((argv) => (argv[0] === "fail" ? { code: 1 } : { code: 0 }));
    const r = await runCheck({ check: { commands: [["ok", "one"], ["fail", "two"], ["never", "three"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(r.evidence.map((e) => e.code)).toEqual(["command_ok", "command_failed"]);
    expect(procs.map((p) => p.argv[0])).toEqual(["ok", "fail"]);
  });
  it("mustChange fails on an empty diff, passes on changes, and is skipped when tracking is unavailable", async () => {
    const { host } = fakeHost();
    const input = baseInput();
    expect((await runCheck({ check: { mustChange: true }, input: { ...input, changed: [] }, host, cwd: "/p" })).evidence).toContainEqual({ code: "no_change", ok: false, detail: "no file changed" });
    expect((await runCheck({ check: { mustChange: true }, input: { ...input, changed: ["a.ts"] }, host, cwd: "/p" })).passed).toBe(true);
    expect((await runCheck({ check: { mustChange: true }, input: { ...input, changed: undefined }, host, cwd: "/p" })).passed).toBe(true);
  });
  it.each(["Cannot find module './foo'", "ENOENT: no such file"])("reports command_failed, not unavailable, for %s in output", async (text) => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler((_argv, onData) => {
      onData(`${text}: node`);
      return { code: 1 };
    });
    const r = await runCheck({ check: { commands: [["node", "x.ts"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_failed")?.detail).toBe(`node x.ts exited 1: ${text}: node`);
    expect(code(r, "command_unavailable")).toBeUndefined();
  });
  it.each([127, 126])("reports command_unavailable for exit %s", async (exitCode) => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler((_argv, onData) => {
      onData("some output");
      return { code: exitCode };
    });
    const r = await runCheck({ check: { commands: [["node", "--version"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_unavailable")?.detail).toContain(`check could not run (environment): node --version exited ${exitCode}`);
    expect(code(r, "command_failed")).toBeUndefined();
  });
  it("reports command_unavailable when the cause starts with 'cannot start'", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler(() => ({ code: -1, cause: "cannot start node: ENOENT" }));
    const r = await runCheck({ check: { commands: [["node", "--version"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_unavailable")?.detail).toBe("check could not run (environment): node --version exited -1 (cannot start node: ENOENT): ");
  });
  it("reports command_failed for a killed-by-signal cause", async () => {
    const { host, setProcHandler } = fakeHost();
    setProcHandler(() => ({ code: -1, cause: "killed by signal SIGTERM" }));
    const r = await runCheck({ check: { commands: [["node", "--version"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "command_failed")?.detail).toBe("node --version exited -1 (killed by signal SIGTERM): ");
  });
  it("stops later commands after command_unavailable", async () => {
    const { host, procs, setProcHandler } = fakeHost();
    setProcHandler((argv) => (argv[0] === "gone" ? { code: 127 } : { code: 0 }));
    const r = await runCheck({ check: { commands: [["gone"], ["never"]] }, input: baseInput(), host, cwd: "/p" });
    expect(r.evidence.map((e) => e.code)).toEqual(["command_unavailable"]);
    expect(procs.map((p) => p.argv[0])).toEqual(["gone"]);
  });
  it("fails on timeout and kills the process", async () => {
    const { host, procs, setProcHandler } = fakeHost();
    setProcHandler(() => "never");
    const r = await runCheck({ check: { commands: [["sleep", "99"]] }, input: baseInput(), host, cwd: "/p", timeoutMs: 20 });
    expect(r.passed).toBe(false);
    expect(code(r, "command_timeout")?.detail).toMatch(/timed out after 20ms/);
    expect(procs[0].killed).toBe(true);
  });
});

describe("runCheck reply rule", () => {
  it("fails an empty reply when nothing changed", async () => {
    const { host } = fakeHost();
    const r = await runCheck({ check: {}, input: baseInput({ reply: "   " }), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "empty_reply")?.detail).toBe("empty reply");
  });
  it("fails an empty reply when tracking is unavailable", async () => {
    const { host } = fakeHost();
    const r = await runCheck({ check: {}, input: baseInput({ reply: "", changed: undefined }), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(code(r, "empty_reply")?.ok).toBe(false);
  });
  it("ignores the reply rule when files changed", async () => {
    const { host } = fakeHost({ "a.ts": "x" });
    const input = baseInput({ reply: "", writes: [{ path: "a.ts", ok: true }], changed: ["a.ts"] });
    const r = await runCheck({ check: {}, input, host, cwd: "/p" });
    expect(r.passed).toBe(true);
  });
});

describe("runCheck cites rule", () => {
  const cited = async (files: Record<string, string>, reply: string, opts: { reads?: number; scope?: string[]; schema?: boolean; externalCite?: RunCheckArgs["externalCite"] } = {}) => {
    const { host } = fakeHost(files);
    const check = { cites: true, ...(opts.schema ? { schema: "health" as const } : {}), ...(opts.scope ? { healthScope: opts.scope } : {}) };
    return runCheck({ check, input: baseInput({ reply, reads: opts.reads }), host, cwd: "/p", ...(opts.externalCite ? { externalCite: opts.externalCite } : {}) });
  };
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join("\n");
  const healthReply = (report: unknown, prose = "Reviewed.") => `${prose}\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\``;
  const healthReport = (path: string, extra: Record<string, unknown> = {}) => ({ files: [{ path, loc: 1, score: 9, band: "Yellow" }], findings: [], notChecked: [], checks: [], ...extra });

  it("passes when every cited path exists", async () => {
    const r = await cited({ "src/a.ts": lines(20), "lib/b.py": "y" }, "Found it in src/a.ts:12 and lib/b.py.");
    expect(r.passed).toBe(true);
    expect(details(r)).toEqual(["cited: src/a.ts:12", "cited: lib/b.py"]);
  });
  it("fails a citation whose line number is past the end of the file", async () => {
    const r = await cited({ "src/a.ts": lines(5) }, "Bug at src/a.ts:40.");
    expect(r.passed).toBe(false);
    expect(code(r, "citation_bad_line")?.detail).toBe("bad line citation: src/a.ts:40");
  });
  it("fails a citation to a missing slash path", async () => {
    const r = await cited({}, "See src/nope.ts:1.");
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: src/nope.ts");
  });
  it("counts root-level files that exist and ignores bare tokens that are not files", async () => {
    const r = await cited({ "README.md": "x" }, "README.md is stale, e.g. version 3.0.0 is wrong.");
    expect(r.passed).toBe(true);
    expect(details(r)).toEqual(["cited: README.md"]);
  });
  it("needs no minimum number of citations", async () => {
    const r = await cited({}, "No issues found.");
    expect(r.passed).toBe(true);
  });

  it("splits glued root filenames in prose enumerations", async () => {
    const r = await cited({ "package.json": "{}", "tsconfig.json": "{}" }, "JSON.parse of package.json/tsconfig.json without try/catch.");
    expect(r.passed).toBe(true);
    expect(details(r)).toEqual(["cited: package.json", "cited: tsconfig.json"]);
  });
  it("skips absent bare parts of a prose enumeration", async () => {
    const r = await cited({}, "reads of run.ts/workspace.ts");
    expect(r.passed).toBe(true);
    expect(r.evidence).toEqual([]);
  });
  it("checks slashed parts of a prose enumeration without re-splitting them", async () => {
    const r = await cited({ "src/a.ts": "x" }, "See src/a.ts/src/nofile.ts.");
    expect(r.passed).toBe(false);
    expect(details(r)).toEqual(["cited: src/a.ts", "missing citation: src/nofile.ts"]);
  });

  it("passes a short form of a file cited in full by the same health report", async () => {
    const full = "packages/protocol/src/index.ts";
    const reply = healthReply(healthReport(full), "The parser entry is protocol/index.ts.");
    const r = await cited({ [full]: "x" }, reply, { schema: true });
    expect(r.passed).toBe(true);
    expect(code(r, "citation_shortform")?.detail).toBe(`cited: protocol/index.ts → ${full}`);
    expect(code(r, "citation_shortform")?.cite).toEqual({ token: "protocol/index.ts", resolved: full });
  });
  it("does not pass a short form with a mismatched directory segment", async () => {
    const full = "packages/protocol/src/index.ts";
    const reply = healthReply(healthReport(full), "The parser entry is wrong-pkg/index.ts.");
    const r = await cited({ [full]: "x" }, reply, { schema: true });
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: wrong-pkg/index.ts");
  });
  it("passes a short form even when two cited files match it", async () => {
    const files = { "packages/a/src/index.ts": "a", "packages/b/src/index.ts": "b" };
    const reply = "packages/a/src/index.ts and packages/b/src/index.ts both matter. See src/index.ts.";
    const r = await cited(files, reply);
    expect(r.passed).toBe(true);
    expect(code(r, "citation_shortform")?.ok).toBe(true);
  });
  it("checks a short-form line number against the resolved files", async () => {
    const full = "packages/protocol/src/index.ts";
    const reply = healthReply(healthReport(full), "The parser entry is protocol/index.ts:999.");
    const r = await cited({ [full]: "one\ntwo" }, reply, { schema: true });
    expect(r.passed).toBe(false);
    expect(code(r, "citation_bad_line")?.detail).toBe("bad line citation: protocol/index.ts:999");
  });

  it("remounts a truncated citation under one scope ancestor", async () => {
    const full = "packages/evals/src/swebench/main.ts";
    const r = await cited({ [full]: "x" }, "The runner is swebench/main.ts.", { scope: [full] });
    expect(r.passed).toBe(true);
    expect(code(r, "citation_remounted")?.detail).toBe(`cited: swebench/main.ts → ${full} (remounted)`);
    expect(code(r, "citation_remounted")?.cite).toEqual({ token: "swebench/main.ts", resolved: full });
  });
  it("fails an ambiguous remount instead of guessing", async () => {
    const files = { "one/z.ts": "1", "two/z.ts": "2", "one/x/a.ts": "1", "two/x/a.ts": "2" };
    const r = await cited(files, "See x/a.ts.", { scope: ["one/z.ts", "two/z.ts"] });
    expect(r.passed).toBe(false);
    const missing = code(r, "citation_missing");
    expect(missing?.detail).toBe("ambiguous citation: x/a.ts (one/x/a.ts, two/x/a.ts)");
    expect(missing?.cite?.candidates).toEqual(["one/x/a.ts", "two/x/a.ts"]);
  });
  it("still fails a fabricated citation", async () => {
    const r = await cited({}, "See swebench/nofile.ts.");
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: swebench/nofile.ts");
  });
  it("never auto-resolves a token with parent segments", async () => {
    const r = await cited({ "etc/x.ts": "x" }, "See src/../../etc/x.ts.", { scope: ["src/z.ts"] });
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: src/../../etc/x.ts");
  });

  it("passes an allowed external citation through the externalCite port", async () => {
    const abs = "/p/node_modules/zod/lib/x.js";
    const r = await cited({}, "See zod/lib/x.js.", { externalCite: async () => ({ status: "allow", abs }) });
    expect(r.passed).toBe(true);
    expect(code(r, "citation_external_granted")?.detail).toBe(`cited (external, approved): zod/lib/x.js → ${abs}`);
  });
  it("fails a denied external citation", async () => {
    const abs = "/p/node_modules/zod/lib/x.js";
    const r = await cited({}, "See zod/lib/x.js.", { externalCite: async () => ({ status: "deny", abs }) });
    expect(r.passed).toBe(false);
    expect(code(r, "citation_external_denied")?.detail).toBe("external citation denied: zod/lib/x.js");
  });
  it("fails as missing when external resolution is null, absent, or throws", async () => {
    for (const externalCite of [async () => null, undefined, async () => { throw new Error("boom"); }]) {
      const r = await cited({}, "See zod/lib/x.js.", { externalCite });
      expect(r.passed).toBe(false);
      expect(code(r, "citation_missing")?.detail).toBe("missing citation: zod/lib/x.js");
    }
  });
  it("does not invoke externalCite for a token that exists in the project", async () => {
    let calls = 0;
    const externalCite = async () => {
      calls++;
      return null;
    };
    const r = await cited({ "src/a.ts": "x" }, "See src/a.ts.", { externalCite });
    expect(r.passed).toBe(true);
    expect(calls).toBe(0);
  });

  it("ignores citation-shaped text inside a valid health json block", async () => {
    const report = healthReport("src/a.ts", {
      findings: [{ path: "src/a.ts", line: 1, smell: "mentions swebench/git.ts", severity: "low", refactor: "propose swebench/git.ts", evidence: "unverified", verification: "read swebench/git.ts" }],
      checks: [{ name: "scan swebench/git.ts", command: "cat swebench/git.ts", status: "not run", detail: "missing swebench/git.ts" }],
    });
    const r = await cited({ "src/a.ts": "x" }, healthReply(report), { schema: true });
    expect(r.passed).toBe(true);
    expect(code(r, "citation_missing")).toBeUndefined();
  });
  it("flags the same token when it appears in prose outside the health json block", async () => {
    const r = await cited({ "src/a.ts": "x" }, healthReply(healthReport("src/a.ts"), "Reviewed. See swebench/git.ts."), { schema: true });
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: swebench/git.ts");
  });
  it("scans json-block text when the schema is not health", async () => {
    const report = healthReport("src/a.ts", { checks: [{ name: "scan", command: "cat swebench/git.ts", status: "not run", detail: "missing" }] });
    const r = await cited({ "src/a.ts": "x" }, healthReply(report, "Reviewed."));
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: swebench/git.ts");
  });
  it("handles invalid health json without throwing or inventing citations", async () => {
    const r = await cited({}, "```json\n{nope\n```", { schema: true });
    expect(r.passed).toBe(false);
    expect(details(r)).toEqual(["health report: invalid JSON"]);
  });

  it("passes an absent proposed file marked in prose", async () => {
    const r = await cited({}, "Add proposed: swebench/git.ts for the refactor.");
    expect(r.passed).toBe(true);
    expect(code(r, "citation_proposed")?.detail).toBe("proposed (not checked): swebench/git.ts");
  });
  it("accepts markdown quoting around a proposed marker", async () => {
    for (const prose of ["proposed: `swebench/git.ts`", "**Proposed:** swebench/git.ts"]) {
      const r = await cited({}, prose);
      expect(r.passed).toBe(true);
      expect(code(r, "citation_proposed")?.ok).toBe(true);
    }
  });
  it("does not exempt a token when any occurrence is unmarked", async () => {
    const r = await cited({}, "proposed: swebench/git.ts then cite swebench/git.ts again");
    expect(r.passed).toBe(false);
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: swebench/git.ts");
  });
  it("exempts only the token directly after a proposed marker", async () => {
    const r = await cited({}, "proposed: a/x.ts and a/y.ts");
    expect(r.passed).toBe(false);
    expect(code(r, "citation_proposed")?.detail).toBe("proposed (not checked): a/x.ts");
    expect(code(r, "citation_missing")?.detail).toBe("missing citation: a/y.ts");
  });
  it("ignores the proposed marker when the file exists and checks the line", async () => {
    const r = await cited({ "src/a.ts": lines(3) }, "proposed: src/a.ts:999");
    expect(r.passed).toBe(false);
    expect(code(r, "citation_bad_line")?.detail).toBe("bad line citation: src/a.ts:999");
  });
  it("does not accept malformed proposed markers", async () => {
    for (const prose of ["proposed file: a/x.ts", "proposed a/x.ts"]) {
      const r = await cited({}, prose);
      expect(r.passed).toBe(false);
      expect(code(r, "citation_missing")?.detail).toBe("missing citation: a/x.ts");
    }
  });
  it("does not invoke externalCite for a proposed token", async () => {
    let calls = 0;
    const externalCite = async () => {
      calls++;
      return null;
    };
    const r = await cited({}, "proposed: zod/lib/x.js", { externalCite });
    expect(r.passed).toBe(true);
    expect(calls).toBe(0);
  });
});

describe("runCheck needsRead rule", () => {
  const nr = async (reads?: number) => {
    const { host } = fakeHost();
    return runCheck({ check: { needsRead: true }, input: baseInput({ reads }), host, cwd: "/p" });
  };
  it("fails when no file was read", async () => {
    for (const reads of [0, undefined]) {
      const r = await nr(reads);
      expect(r.passed).toBe(false);
      expect(code(r, "no_read")?.detail).toBe("no file was read");
    }
  });
  it("passes after one successful read", async () => {
    expect((await nr(1)).passed).toBe(true);
  });
});

describe("runCheck health schema", () => {
  const health = async (files: Record<string, string>, reply: string) => {
    const { host } = fakeHost(files);
    return runCheck({ check: { schema: "health" }, input: baseInput({ reply }), host, cwd: "/p" });
  };
  const good = { files: [{ path: "src/a.ts", loc: 10, score: 8, band: "Yellow" }], findings: [{ path: "src/a.ts", line: 3, smell: "deep nesting", severity: "med", refactor: "extract", evidence: "verified" }], notChecked: ["src/x.ts"], checks: [] };
  it("passes a valid report", async () => {
    const r = await health({ "src/a.ts": "x", "src/x.ts": "x" }, `Review done.\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``);
    expect(r.passed).toBe(true);
    expect(code(r, "health_ok")?.detail).toBe("health: 1 files, 1 findings");
  });
  it("fails on invalid JSON", async () => {
    const r = await health({}, "```json\n{nope\n```");
    expect(r.passed).toBe(false);
    expect(details(r)).toContain("health report: invalid JSON");
  });
  it("fails on the wrong shape", async () => {
    const r = await health({}, `\`\`\`json\n${JSON.stringify({ files: [{ path: 1 }] })}\n\`\`\``);
    expect(r.passed).toBe(false);
    expect(details(r)[0]).toContain("health report: files[0]");
  });
  it("fails invalid loc and score values", async () => {
    const bad = { ...good, files: [{ path: "src/a.ts", loc: 10, score: 342, band: "Yellow" }], findings: [], notChecked: [] };
    const r = await health({ "src/a.ts": "x" }, `\`\`\`json\n${JSON.stringify(bad)}\n\`\`\``);
    expect(r.passed).toBe(false);
    expect(details(r)[0]).toContain("health report: files[0]");
  });
  it("fails when a reported path is missing", async () => {
    const r = await health({}, `\`\`\`json\n${JSON.stringify(good)}\n\`\`\``);
    expect(r.passed).toBe(false);
    expect(details(r)).toContain("health report: missing file src/a.ts");
  });
  it("does not remount a missing scoped path to itself", async () => {
    const report = { files: [{ path: "src/missing.ts", loc: 1, score: 9, band: "Yellow" }], findings: [], notChecked: [] };
    const { host } = fakeHost({});
    const reply = `\`\`\`json\n${JSON.stringify(report)}\n\`\`\``;
    const r = await runCheck({ check: { schema: "health", healthScope: ["src/missing.ts"] }, input: baseInput({ reply }), host, cwd: "/p" });
    const bad = code(r, "health_invalid");
    expect(bad?.detail).toBe("health report: missing file src/missing.ts");
    expect(bad?.cite).toBeUndefined();
  });
  it("adds a did-you-mean hint when a missing report path remounts uniquely", async () => {
    const full = "packages/evals/src/swebench/main.ts";
    const short = "swebench/main.ts";
    const report = {
      files: [
        { path: full, loc: 1, score: 9, band: "Yellow" },
        { path: short, loc: 1, score: 9, band: "Yellow" },
      ],
      findings: [],
      notChecked: [],
    };
    const { host } = fakeHost({ [full]: "x" });
    const reply = `\`\`\`json\n${JSON.stringify(report)}\n\`\`\``;
    const r = await runCheck({ check: { schema: "health", healthScope: [full] }, input: baseInput({ reply }), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    const bad = code(r, "health_invalid");
    expect(bad?.detail).toBe(`health report: missing file ${short} (did you mean ${full}?)`);
    expect(bad?.cite).toEqual({ token: short, resolved: full });
  });
  it("fails with zero or two json blocks", async () => {
    expect(details(await health({}, "no block"))).toContain("health report: expected exactly one ```json block, found 0");
    const two = `\`\`\`json\n${JSON.stringify(good)}\n\`\`\`\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``;
    expect(details(await health({ "src/a.ts": "x" }, two))).toContain("health report: expected exactly one ```json block, found 2");
  });
  it("requires evidence status and a structured check status", async () => {
    for (const bad of [
      { ...good, findings: [{ ...good.findings[0], evidence: "seen" }], notChecked: [] },
      { ...good, findings: [], notChecked: [], checks: [{ name: "test", command: "npm test", status: "blocked", detail: "policy" }] },
    ]) {
      const r = await health({ "src/a.ts": "x" }, `\`\`\`json\n${JSON.stringify(bad)}\n\`\`\``);
      expect(r.passed).toBe(false);
      expect(details(r)[0]).toMatch(/health report: (findings|checks)\[0\]/);
    }
  });
  it("requires declared file and range scopes in files", async () => {
    const { host } = fakeHost({ "src/a.ts": "x", "src/b.ts": "x" });
    const scoped = { files: [{ path: "src/a.ts", loc: 1, score: 9, band: "Yellow" }], findings: [], notChecked: [] };
    const reply = `\`\`\`json\n${JSON.stringify(scoped)}\n\`\`\``;
    const r = await runCheck({ check: { schema: "health", healthScope: ["src/a.ts", "src/b.ts:10-20"] }, input: baseInput({ reply }), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(details(r)).toContain("health report: scope not covered: src/b.ts:10-20");
    scoped.files.push({ path: "src/b.ts", loc: 2, score: 8, band: "Yellow", range: "10-20" });
    const ok = await runCheck({ check: { schema: "health", healthScope: ["src/a.ts", "src/b.ts:10-20"] }, input: baseInput({ reply: `\`\`\`json\n${JSON.stringify(scoped)}\n\`\`\`` }), host, cwd: "/p" });
    expect(ok.passed).toBe(true);
  });
  it("treats a null or empty range as omitted for a whole-file scope", async () => {
    const { host } = fakeHost({ "src/a.ts": "x" });
    for (const range of [null, ""]) {
      const report = { files: [{ path: "src/a.ts", loc: 1, score: 9, band: "Yellow", range }], findings: [], notChecked: [] };
      const r = await runCheck({ check: { schema: "health", healthScope: ["src/a.ts"] }, input: baseInput({ reply: `\`\`\`json\n${JSON.stringify(report)}\n\`\`\`` }), host, cwd: "/p" });
      expect(r.passed).toBe(true);
    }
  });
  it("limits a scope-less health task to checks only", async () => {
    const check = { schema: "health" as const, healthScope: [] };
    const only = { files: [], findings: [], notChecked: [], checks: [{ name: "unit", command: "npm test", status: "pass", detail: "ok" }] };
    const { host } = fakeHost({ "src/a.ts": "x" });
    const ok = await runCheck({ check, input: baseInput({ reply: `\`\`\`json\n${JSON.stringify(only)}\n\`\`\`` }), host, cwd: "/p" });
    expect(ok.passed).toBe(true);
    const polluted = { ...only, files: [{ path: "src/a.ts", loc: 1, score: 9, band: "Yellow" }] };
    const r = await runCheck({ check, input: baseInput({ reply: `\`\`\`json\n${JSON.stringify(polluted)}\n\`\`\`` }), host, cwd: "/p" });
    expect(r.passed).toBe(false);
    expect(details(r)[0]).toContain("checks task");
  });
  it("rejects absolute report paths", async () => {
    const r = await health({}, `\`\`\`json\n${JSON.stringify({ files: [{ path: "/tmp/a.ts", loc: 1, score: 8, band: "Yellow" }], findings: [], notChecked: [] })}\n\`\`\``);
    expect(r.passed).toBe(false);
    expect(details(r)[0]).toContain("path must be project-relative");
  });
});

describe("declaredCheck", () => {
  it("maps the declared contract to files and command only", () => {
    expect(declaredCheck({ command: ["npm", "test"], files: ["b.ts"] })).toEqual({ files: ["b.ts"], commands: [["npm", "test"]] });
    expect(declaredCheck().commands).toBeUndefined();
    expect(declaredCheck().files).toEqual([]);
  });
});

describe("evidenceText and failureText", () => {
  it("evidenceText lists all details; failureText only the failing ones", async () => {
    const { host, setProcHandler } = fakeHost({ "a.ts": "x" });
    setProcHandler(() => ({ code: 1 }));
    const r = await runCheck({ check: { files: ["a.ts"], commands: [["npm", "test"]] }, input: baseInput(), host, cwd: "/p" });
    expect(details(r)).toEqual(["changed: a.ts", "npm test exited 1: "]);
    expect(failureText(r)).toBe("npm test exited 1: ");
  });
});
