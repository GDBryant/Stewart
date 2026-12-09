import { describe, expect, it } from "vitest";
import { projectTools } from "../src/builtins.js";
import { HealthBatches } from "../src/healthBatches.js";
import { ProjectPaths } from "../src/projectPaths.js";
import { ToolRegistry, type Tool } from "../src/types.js";
import { fakeHost } from "@stewart/kernel";

async function setup(files: Record<string, string>) {
  const h = fakeHost(files);
  const paths = await ProjectPaths.forProject(h.host);
  const reg = projectTools(h.host, paths);
  return { reg, files: h.files, procs: h.procs, setProcHandler: h.setProcHandler };
}

const sig = new AbortController().signal;

describe("ReadFile", () => {
  it("reads a file with line numbers and ranges", async () => {
    const { reg } = await setup({ "a.ts": "l1\nl2\nl3" });
    const t = reg.find("ReadFile")!;
    expect(await t.execute({ path: "a.ts" }, null, sig)).toBe("1: l1\n2: l2\n3: l3");
    expect(await t.execute({ path: "a.ts", start_line: 2, end_line: 3 }, null, sig)).toBe("2: l2\n3: l3");
  });

  it("does not emit a phantom line after a trailing newline and handles empty files", async () => {
    const { reg } = await setup({ "t.ts": "l1\nl2\n", "empty.ts": "" });
    const t = reg.find("ReadFile")!;
    expect(await t.execute({ path: "t.ts" }, null, sig)).toBe("1: l1\n2: l2");
    expect(await t.execute({ path: "t.ts", start_line: 2 }, null, sig)).toBe("2: l2");
    await expect(t.execute({ path: "t.ts", start_line: 3 }, null, sig)).rejects.toThrow(/has 2 lines/);
    expect(await t.execute({ path: "empty.ts" }, null, sig)).toBe("(empty file)");
    const s = reg.find("Search")!;
    expect(await s.execute({ query: "l" }, null, sig)).toBe("t.ts:1: l1\nt.ts:2: l2");
  });

  it("rejects escapes, denied dirs, missing, binary and huge files", async () => {
    const { reg } = await setup({ "a.ts": "x", "b.bin": "a\0b", ".git/cfg": "x" });
    const t = reg.find("ReadFile")!;
    await expect(t.execute({ path: "../out" }, null, sig)).rejects.toThrow(/escapes/);
    await expect(t.execute({ path: ".git/cfg" }, null, sig)).rejects.toThrow(/denied/);
    await expect(t.execute({ path: "nope" }, null, sig)).rejects.toThrow(/not found/);
    await expect(t.execute({ path: "b.bin" }, null, sig)).rejects.toThrow(/binary/);
    await expect(t.execute({ path: "a.ts", start_line: 5 }, null, sig)).rejects.toThrow(/line range/);
  });


  it("projects the whole file before selecting a range", async () => {
    const { reg, files } = await setup({ ".env": "before\npassword=abc\nafter" });
    const t = reg.find("ReadFile")!;
    const seen: string[] = [];
    const projectText = (text: string) => {
      seen.push(text);
      return { status: "redacted" as const, text: text.replace(/^password=.*$/m, "# [Stewart: secret redacted]"), count: 1, kinds: ["secret assignment"] };
    };
    const out = await t.execute({ path: ".env", start_line: 2, end_line: 2 }, null, sig, { projectText });
    expect(out).toBe("2: # [Stewart: secret redacted]");
    expect(seen[0]).toBe("before\npassword=abc\nafter");
    expect(files[".env"]).toBe("before\npassword=abc\nafter");
  });

  it("fails closed when a full file is uninspectable", async () => {
    const { reg } = await setup({ ".env": "password=abc" });
    const t = reg.find("ReadFile")!;
    await expect(
      t.execute({ path: ".env" }, null, sig, { projectText: () => ({ status: "uninspectable" as const, reason: "budget" }) }),
    ).rejects.toThrow("file content could not be inspected safely");
  });

  it("names the size, the limit and a partial-read path for huge files", async () => {
    const { reg } = await setup({ "huge.ts": "x".repeat(1_000_001) });
    const t = reg.find("ReadFile")!;
    await expect(t.execute({ path: "huge.ts" }, null, sig)).rejects.toThrow(
      "file too large: huge.ts (1000001 bytes, limit 1000000); use Search with path, or RunTerminal with sed -n 'START,ENDp' to read part of it",
    );
  });
});

describe("FindFiles", () => {
  it("matches globs and reports overflow", async () => {
    const { reg } = await setup({ "src/a.ts": "", "src/b.ts": "", "src/x/c.ts": "", "README.md": "" });
    const t = reg.find("FindFiles")!;
    const out = await t.execute({ glob: "src/**" }, null, sig);
    expect(out.split("\n")).toHaveLength(3);
    expect(await t.execute({ glob: "*.md" }, null, sig)).toBe("README.md");
    expect(await t.execute({ glob: "*.py" }, null, sig)).toBe("no files matched");
    await expect(t.execute({ glob: "[" }, null, sig)).rejects.toThrow();
  });

  it("matches the glob against the path relative to the given dir", async () => {
    const { reg } = await setup({ "modules/kernel/src/a.ts": "x", "modules/kernel/src/deep/b.ts": "x", "modules/kernel/README.md": "x", "other/c.ts": "x" });
    const t = reg.find("FindFiles")!;
    expect(await t.execute({ glob: "*.ts", path: "modules/kernel/src" }, null, sig)).toBe("modules/kernel/src/a.ts");
    expect(await t.execute({ glob: "**/*.ts", path: "modules/kernel" }, null, sig)).toBe(
      "modules/kernel/src/a.ts\nmodules/kernel/src/deep/b.ts",
    );
    expect(await t.execute({ glob: "modules/kernel/**/*.ts" }, null, sig)).toBe(
      "modules/kernel/src/a.ts\nmodules/kernel/src/deep/b.ts",
    );
    expect(await t.execute({ glob: "*.zz", path: "modules/kernel" }, null, sig)).toBe("no files matched");
    const out = await t.execute({ glob: "*.ts", path: "modules/kernel/src" }, null, sig);
    expect(out).not.toContain("other/c.ts");
    expect(out).not.toContain("README.md");
  });
});

describe("Search", () => {
  it("finds literal and regex matches with line numbers", async () => {
    const { reg } = await setup({ "a.ts": "foo\nbar", "b.ts": "foo2" });
    const t = reg.find("Search")!;
    expect(await t.execute({ query: "foo" }, null, sig)).toBe("a.ts:1: foo\nb.ts:1: foo2");
    expect(await t.execute({ query: "ba.", regex: true }, null, sig)).toBe("a.ts:2: bar");
    expect(await t.execute({ query: "zz" }, null, sig)).toBe("no matches");
    await expect(t.execute({ query: "(", regex: true }, null, sig)).rejects.toThrow(/invalid regex/);
  });

  it("skips binary files", async () => {
    const { reg } = await setup({ "b.bin": "x\0foo" });
    expect(await reg.find("Search")!.execute({ query: "foo" }, null, sig)).toBe("no matches");
  });

  it("searches a single file when path names one", async () => {
    const { reg } = await setup({ "src/a.ts": "foo\nbar", "src/b.ts": "foo" });
    const t = reg.find("Search")!;
    expect(await t.execute({ query: "foo", path: "src/a.ts" }, null, sig)).toBe("src/a.ts:1: foo");
  });

  it("searches a file even when list throws for it", async () => {
    const h = fakeHost({ "f.ts": "foo" });
    const host = {
      ...h.host,
      files: {
        ...h.host.files,
        list: async (dir: string) => {
          if (dir === ".") return [] as string[];
          throw new Error("ENOTDIR");
        },
      },
    };
    const paths = await ProjectPaths.forProject(host);
    const t = projectTools(host, paths).find("Search")!;
    expect(await t.execute({ query: "foo", path: "f.ts" }, null, sig)).toBe("f.ts:1: foo");
  });
});

describe("ListCodeFiles", () => {
  it("returns source files LOC-desc with tab separators", async () => {
    const { reg } = await setup({ "src/big.ts": "a\nb\nc", "src/small.ts": "a", "lib/x.py": "a\nb", "README.md": "doc" });
    const t = reg.find("ListCodeFiles")!;
    const out = (await t.execute({}, null, sig)) as string;
    const lines = out.split("\n");
    expect(lines[0]).toBe("src/big.ts\t3");
    expect(lines[1]).toBe("lib/x.py\t2");
    expect(lines[2]).toBe("src/small.ts\t1");
    expect(out).not.toContain("README.md");
  });

  it("excludes dist, tests and dotdirs; include_tests adds them back", async () => {
    const { reg } = await setup({
      "src/a.ts": "x",
      "dist/a.js": "x",
      "src/a.test.ts": "x",
      "test/util.ts": "x",
      ".hidden/b.ts": "x",
      "node_modules/m/index.js": "x",
      "src/a.d.ts": "x",
    });
    const t = reg.find("ListCodeFiles")!;
    expect(await t.execute({}, null, sig)).toBe("src/a.ts\t1");
    const withTests = (await t.execute({ include_tests: true }, null, sig)) as string;
    expect(withTests).toContain("src/a.test.ts\t1");
    expect(withTests).toContain("test/util.ts\t1");
    expect(withTests).not.toContain("dist/a.js");
    expect(withTests).not.toContain(".hidden/b.ts");
  });

  it("scopes to path and rejects escapes", async () => {
    const { reg } = await setup({ "src/a.ts": "x", "other/b.ts": "x" });
    const t = reg.find("ListCodeFiles")!;
    expect(await t.execute({ path: "src" }, null, sig)).toBe("src/a.ts\t1");
    await expect(t.execute({ path: "../out" }, null, sig)).rejects.toThrow(/escapes workspace/);
  });

  it("reports oversize files as ?", async () => {
    const { reg } = await setup({ "huge.ts": "x".repeat(1_000_001), "a.ts": "x" });
    const t = reg.find("ListCodeFiles")!;
    expect(await t.execute({}, null, sig)).toBe("a.ts\t1\nhuge.ts\t?");
  });
});

describe("WriteFile / EditFile", () => {
  it("writes a new file via preview+execute", async () => {
    const { reg, files } = await setup({});
    const t = reg.find("WriteFile")!;
    const preview = await t.preview!({ path: "n.ts", content: "hello" });
    expect(await t.execute({ path: "n.ts", content: "hello" }, preview, sig)).toMatch(/wrote n.ts/);
    expect(files["n.ts"]).toBe("hello");
  });

  it("rejects stale previews (file changed since preview)", async () => {
    const { reg, files } = await setup({ "a.ts": "v1" });
    const t = reg.find("WriteFile")!;
    const preview = await t.preview!({ path: "a.ts", content: "v2" });
    files["a.ts"] = "someone else";
    await expect(t.execute({ path: "a.ts", content: "v2" }, preview, sig)).rejects.toThrow(/changed since preview/);
  });

  it("edits text, requires unique anchor unless replace_all", async () => {
    const { reg, files } = await setup({ "a.ts": "x a x" });
    const t = reg.find("EditFile")!;
    await expect(t.preview!({ path: "a.ts", old_string: "x", new_string: "y" })).rejects.toThrow(/matches 2 times/);
    const p = await t.preview!({ path: "a.ts", old_string: "x", new_string: "y", replace_all: true });
    expect(await t.execute({ path: "a.ts", old_string: "x", new_string: "y", replace_all: true }, p, sig)).toBe("edited a.ts");
    expect(files["a.ts"]).toBe("y a y");
    await expect(t.preview!({ path: "a.ts", old_string: "zzz", new_string: "q" })).rejects.toThrow(/not found/);
    await expect(t.preview!({ path: "a.ts", old_string: "", new_string: "q" })).rejects.toThrow(/empty/);
  });
});

describe("RunTerminal", () => {
  it("runs a command and captures output + exit code", async () => {
    const { reg, setProcHandler } = await setup({});
    setProcHandler((_argv, onData) => {
      onData("out\n");
      return { code: 3 };
    });
    const t = reg.find("RunTerminal")!;
    const p = await t.preview!({ command: "make x" });
    expect(await t.execute({ command: "make x" }, p, sig)).toBe("exit code: 3\nout\n");
  });

  it("appends the cause for a Windows start failure", async () => {
    const { reg, setProcHandler } = await setup({});
    setProcHandler(() => ({ code: 3221225794 }));
    const t = reg.find("RunTerminal")!;
    const p = await t.preview!({ command: "make x" });
    expect(await t.execute({ command: "make x" }, p, sig)).toBe(
      "exit code: 3221225794 (process failed to start (Windows 0xC0000142, DLL initialisation failed))\n",
    );
  });

  it("names the cause for a shell exit code", async () => {
    const { reg, setProcHandler } = await setup({});
    setProcHandler(() => ({ code: 127 }));
    const t = reg.find("RunTerminal")!;
    const p = await t.preview!({ command: "make x" });
    expect(await t.execute({ command: "make x" }, p, sig)).toBe("exit code: 127 (command not found)\n");
  });

  it("prefers a cause reported by the handle over the table", async () => {
    const { reg, setProcHandler } = await setup({});
    setProcHandler(() => ({ code: -1, cause: "cannot start make: ENOENT" }));
    const t = reg.find("RunTerminal")!;
    const p = await t.preview!({ command: "make x" });
    expect(await t.execute({ command: "make x" }, p, sig)).toBe("exit code: -1 (cannot start make: ENOENT)\n");
  });

  it("rejects a command changed since approval", async () => {
    const { reg } = await setup({});
    const t = reg.find("RunTerminal")!;
    const p = await t.preview!({ command: "ls" });
    await expect(t.execute({ command: "rm -rf ." }, p, sig)).rejects.toThrow(/changed since approval/);
  });

  it("kills the process tree on abort", async () => {
    const { reg, procs, setProcHandler } = await setup({});
    setProcHandler(() => "never");
    const t = reg.find("RunTerminal")!;
    const p = await t.preview!({ command: "sleep 99" });
    const ctl = new AbortController();
    const exec = t.execute({ command: "sleep 99" }, p, ctl.signal);
    ctl.abort();
    const out = await exec;
    expect(out).toContain("exit code: -1");
    expect(procs[0].killed).toBe(true);
  });
});

describe("ToolRegistry validation", () => {
  it("validates required args and types", async () => {
    const { reg } = await setup({});
    expect(reg.validate({ id: "1", name: "Nope", arguments: {} })).toMatch(/unknown tool/);
    expect(reg.validate({ id: "1", name: "ReadFile", arguments: {} })).toMatch(/missing required/);
    expect(reg.validate({ id: "1", name: "ReadFile", arguments: { path: 5 } })).toMatch(/expected type string/);
    expect(reg.validate({ id: "1", name: "ReadFile", arguments: { path: "a", bogus: 1 } })).toMatch(/unexpected argument/);
    expect(reg.validate({ id: "1", name: "ReadFile", arguments: { path: "a" } })).toBeNull();
  });
});

describe("ToolRegistry array-argument coercion", () => {
  const listTool: Tool = {
    spec: {
      name: "List",
      description: "",
      parameters: { type: "object", additionalProperties: false, properties: { files: { type: "array", items: { type: "string" } }, note: { type: "string" } } },
    },
    requiresApproval: false,
    execute: async () => "ok",
  };
  const reg = new ToolRegistry([listTool]);
  const check = (args: Record<string, unknown>) => {
    const call = { id: "1", name: "List", arguments: args };
    return { err: reg.validate(call), args: call.arguments as Record<string, unknown> };
  };

  it("parses an array sent as a JSON string, in place", () => {
    const r = check({ files: '["a.py", "b.py"]' });
    expect(r.err).toBeNull();
    expect(r.args.files).toEqual(["a.py", "b.py"]);
  });

  it("still rejects a non-JSON string, a JSON non-array, and wrong element types", () => {
    expect(check({ files: "a.py" }).err).toMatch(/expected type array/);
    expect(check({ files: '{"a":1}' }).err).toMatch(/expected type array/);
    expect(check({ files: "[not json" }).err).toMatch(/expected type array/);
    expect(check({ files: "[1, 2]" }).err).not.toBeNull();
  });

  it("leaves string-typed arguments that look like arrays alone", () => {
    const r = check({ note: "[1,2]" });
    expect(r.err).toBeNull();
    expect(r.args.note).toBe("[1,2]");
  });
});

describe("ApplyPatch / GetProblems / GetDiff / ReadImage / GenerateImage", () => {
  it("applies a unified diff patch and rejects bad hunks", async () => {
    const { reg, files } = await setup({ "a.ts": "line1\nline2\nline3" });
    const t = reg.find("ApplyPatch")!;
    const patch = "--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n line1\n-line2\n+line2_mod\n line3";
    const p = await t.preview!({ path: "a.ts", patch });
    expect(await t.execute({ path: "a.ts", patch }, p, sig)).toBe("patched a.ts");
    expect(files["a.ts"]).toBe("line1\nline2_mod\nline3");
    await expect(t.preview!({ path: "a.ts", patch: "not a patch" })).rejects.toThrow(/no hunks/);
    await expect(t.preview!({ path: "a.ts", patch: "@@ -1,1 +1,1 @@\n-missing\n+new" })).rejects.toThrow(/failed to apply/);
  });

  it("lists diagnostics via GetProblems and git diff via GetDiff", async () => {
    const h = fakeHost({ "a.ts": "x" });
    h.host.diag.problems = async () => [{ path: "a.ts", line: 4, severity: "ERROR", message: "bad type" }];
    h.setProcHandler((_argv, onData) => {
      onData("diff --git a/a.ts b/a.ts\n+x\n");
      return { code: 0 };
    });
    const paths = await ProjectPaths.forProject(h.host);
    const reg = projectTools(h.host, paths);
    expect(await reg.find("GetProblems")!.execute({}, null, sig)).toBe("a.ts:4 [ERROR]: bad type");
    expect(await reg.find("GetDiff")!.execute({ path: "a.ts", staged: true }, null, sig)).toContain("diff --git");
  });

  it("reads and generates image assets", async () => {
    const { reg, files } = await setup({ "assets/logo.png": " b64:aGk=", "assets/logo.svg": "<svg/>" });
    const img = await reg.find("ReadImage")!.execute({ path: "assets/logo.png" }, null, sig);
    expect(img.text).toContain("image assets/logo.png");
    expect(img.images[0]).toMatch(/^data:image\/png;base64,/);
    await expect(reg.find("ReadImage")!.execute({ path: "assets/logo.svg" }, null, sig)).rejects.toThrow(/not an image/);
    await expect(reg.find("ReadImage")!.execute({ path: "assets/missing.png" }, null, sig)).rejects.toThrow(/not found/);
    const gen = reg.find("GenerateImage")!;
    const p = await gen.preview!({ path: "assets/new.svg", prompt: "flow diagram" });
    expect(p).toEqual({ kind: "other", category: "OTHER", path: "assets/new.svg" });
    expect(await gen.execute({ path: "assets/new.svg", prompt: "flow diagram" }, p, sig)).toBe("generated assets/new.svg");
    expect(files["assets/new.svg"]).toContain("<svg");
  });

  it("allows .stewart/scratch while denying other .stewart files, and auto-approves scratch writes", async () => {
    const { reg, files } = await setup({});
    const w = reg.find("WriteFile")!;
    await expect(w.preview!({ path: ".stewart/roles.yaml", content: "x" })).rejects.toThrow(/denied/);
    const p = await w.preview!({ path: ".stewart/scratch/note.txt", content: "ok" });
    await w.execute({ path: ".stewart/scratch/note.txt", content: "ok" }, p, sig);
    expect(files[".stewart/scratch/note.txt"]).toBe("ok");
    const { Grants } = await import("@stewart/permissions");
    const g = new Grants();
    expect(g.isGranted("EDITS", p)).toBe(true);
    expect(g.audit[0]).toMatchObject({ decision: "auto", category: "EDITS", target: ".stewart/scratch/note.txt" });
  });

  it("registers external ToolProvider plugins under MCP:<server> categories", async () => {
    const { reg } = await setup({});
    const { categoryOf } = await import("@stewart/permissions");
    reg.registerProvider({
      id: "linear",
      tools: () => [
        {
          spec: { name: "linear_list", description: "list issues", parameters: { type: "object", properties: {} } },
          requiresApproval: true,
          execute: async () => "issues",
        },
      ],
    });
    const tool = reg.find("linear_list")!;
    expect(tool.category).toBe("MCP:linear");
    const preview = await tool.preview!({});
    expect(categoryOf(preview, tool)).toBe("MCP:linear");
    expect(await tool.execute({}, preview, sig)).toBe("issues");
  });
});

describe("HealthBatches", () => {
  async function tool(files: Record<string, string>) {
    const h = fakeHost(files);
    const paths = await ProjectPaths.forProject(h.host);
    return new HealthBatches(h.host, paths);
  }
  const many = (n: number, loc = 1): Record<string, string> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/f${String(i).padStart(3, "0")}.ts`, "x\n".repeat(loc)]));

  it("splits source files into batches of at most 8 files with a summary header", async () => {
    const out = (await (await tool({ ...many(10), "README.md": "doc", "dist/a.js": "x" })).execute({}, null, sig)) as string;
    const lines = out.split("\n");
    expect(lines[0]).toMatch(/^10 files, 10 lines, 2 batches\./);
    expect(lines[1]).toMatch(/^batch 1 \(8 files, 8 lines\): src\/f000\.ts /);
    expect(lines[2]).toMatch(/^batch 2 \(2 files, 2 lines\): src\/f008\.ts src\/f009\.ts$/);
    expect(lines[3]).toBe("[end of batches]");
    expect(out).not.toContain("README.md");
    expect(out).not.toContain("dist/");
  });
  it("pages by from, naming the next page and rejecting one past the end", async () => {
    const t = await tool(many(8 * 20));
    const first = (await t.execute({}, null, sig)) as string;
    expect(first.split("\n").filter((l) => l.startsWith("batch ")).length).toBe(15);
    expect(first).toContain("[next: from=16; 5 batches remain]");
    const second = (await t.execute({ from: 16 }, null, sig)) as string;
    expect(second).toContain("batch 20 ");
    expect(second).toContain("[end of batches]");
    expect(await t.execute({ from: 99 }, null, sig)).toBe("no batch 99; there are 20");
  });
  it("keeps big files in their own batch, and an oversize file counts as 3000 lines", async () => {
    const out = (await (await tool({ "a.ts": "x\n".repeat(2900), "b.ts": "x\n".repeat(200), "huge.ts": "x".repeat(1_000_001) })).execute({}, null, sig)) as string;
    expect(out).toMatch(/3 batches/);
    expect(out).toContain("batch 3 (1 files, 3000 lines): huge.ts");
  });
  it("scopes to path, honours include_tests, reports empty, and rejects escapes and missing dirs", async () => {
    const t = await tool({ "src/a.ts": "x", "src/a.test.ts": "x", "other/b.ts": "x" });
    expect(await t.execute({ path: "src" }, null, sig)).toContain("batch 1 (1 files, 1 lines): src/a.ts");
    expect(await t.execute({ path: "src", include_tests: true }, null, sig)).toContain("src/a.test.ts");
    expect(await (await tool({ "README.md": "d" })).execute({}, null, sig)).toBe("no source files");
    await expect(t.execute({ path: "../x" }, null, sig)).rejects.toThrow(/escapes workspace/);
    await expect(t.execute({ path: "nope" }, null, sig)).rejects.toThrow(/not found/);
  });
});
