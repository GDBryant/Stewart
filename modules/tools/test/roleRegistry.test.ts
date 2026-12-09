import { describe, expect, it } from "vitest";
import { ToolRegistry } from "../src/types.js";
import { projectTools } from "../src/builtins.js";
import { ProjectPaths } from "../src/projectPaths.js";
import { fakeHost } from "@stewart/kernel";
import { loadConfig } from "@stewart/config";
import { DEFAULT_ROLES_YAML } from "@stewart/roles-skills";
import type { RoleDef } from "@stewart/config";

const role = (over: Partial<RoleDef> = {}): RoleDef => ({
  id: "r", enabled: true, skills: [], tools: [], writePaths: [], turnBudget: 25, ...over,
});

describe("ToolRegistry.for", () => {
  const mk = async () => {
    const { host } = fakeHost({ "a.ts": "x", "docs/x.md": "d" });
    const paths = await ProjectPaths.forProject(host);
    return projectTools(host, paths);
  };

  it("filters tools to the role list", async () => {
    const reg = (await mk()).for(role({ tools: ["ReadFile", "Search"] }));
    expect(reg.tools.map((t) => t.spec.name).sort()).toEqual(["ReadFile", "Search"]);
    expect(reg.find("WriteFile")).toBeUndefined();
  });

  it("empty tools list means unrestricted", async () => {
    const all = await mk();
    const reg = all.for(role({ tools: [] }));
    expect(reg.tools.length).toBe(all.tools.length);
  });

  it("a read-only role registry exposes the listed tools", async () => {
    const reg = (await mk()).for(role({ tools: ["CodeMetrics", "RunTerminal", "ReadFile"] }));
    const names = reg.tools.map((t) => t.spec.name);
    expect(names).toEqual(["ReadFile", "CodeMetrics", "RunTerminal"]);
  });

  it("enforces the investigator read-only program allow-list on RunTerminal", async () => {
    const reg = (await mk()).for(role({ id: "investigator", tools: ["RunTerminal"] }));
    const term = reg.find("RunTerminal")!;
    await expect(term.preview!({ command: "ls -la" })).resolves.toBeTruthy();
    await expect(term.preview!({ command: "git status" })).resolves.toBeTruthy();
    await expect(term.preview!({ command: "git diff HEAD" })).resolves.toBeTruthy();
    await expect(term.preview!({ command: "rm -rf src" })).rejects.toThrow(/not allowed for read-only role investigator/);
    await expect(term.preview!({ command: "git commit -m wip" })).rejects.toThrow(/not allowed for read-only role investigator/);
    await expect(term.preview!({ command: "echo pwn > a.ts" })).rejects.toThrow(/not allowed for read-only role investigator/);
  });

  it("rejects a write outside writePaths before preview", async () => {
    const reg = (await mk()).for(role({ tools: ["WriteFile"], writePaths: ["docs/**"] }));
    const w = reg.find("WriteFile")!;
    await expect(w.preview!({ path: "src/x.ts", content: "c" })).rejects.toThrow(/outside this role's writePaths/);
    await expect(w.preview!({ path: "docs/x.md", content: "c" })).resolves.toBeTruthy();
  });

  it("unrestricted writePaths allow any path", async () => {
    const reg = (await mk()).for(role({ tools: ["WriteFile"], writePaths: [] }));
    await expect(reg.find("WriteFile")!.preview!({ path: "src/x.ts", content: "c" })).resolves.toBeTruthy();
  });

  it("denies a denied-dir or outside write before execute", async () => {
    const { host, files } = fakeHost({ "a.ts": "x" });
    const paths = await ProjectPaths.forProject(host);
    const reg = projectTools(host, paths).for(role({ tools: ["WriteFile"], writePaths: [] }));
    const w = reg.find("WriteFile")!;
    await expect(w.execute({ path: ".stewart/plans/x.md", content: "c" }, null, new AbortController().signal)).rejects.toThrow(/path denied/);
    await expect(w.execute({ path: "../out.txt", content: "c" }, null, new AbortController().signal)).rejects.toThrow(/outside the project/);
    expect(files[".stewart/plans/x.md"]).toBeUndefined();
  });

  it("rejects normalised writePaths escapes for path-carrying tools", async () => {
    const { host, files } = fakeHost({ "src/app.ts": "code", "docs/x.md": "d" });
    const paths = await ProjectPaths.forProject(host);
    const reg = projectTools(host, paths).for(role({ tools: ["GenerateImage", "WriteFile"], writePaths: ["docs/**"] }));
    const gen = reg.find("GenerateImage")!;
    const w = reg.find("WriteFile")!;
    const sig = new AbortController().signal;
    await expect(gen.preview!({ path: "docs/../src/app.ts", prompt: "p" })).rejects.toThrow(/outside this role's writePaths/);
    await expect(gen.execute({ path: "docs/../src/app.ts", prompt: "p" }, null, sig)).rejects.toThrow(/outside this role's writePaths/);
    await expect(w.preview!({ path: "docs/../src/app.ts", content: "c" })).rejects.toThrow(/outside this role's writePaths/);
    expect(files["src/app.ts"]).toBe("code");
    await expect(gen.execute({ path: "docs/a/../img.svg", prompt: "p" }, null, sig)).resolves.toContain("generated");
  });

  it("resolves absolute in-workspace write paths before the role fence", async () => {
    const { host } = fakeHost({ "src/app.ts": "code", "docs/x.md": "d" });
    const paths = await ProjectPaths.forProject(host);
    const reg = projectTools(host, paths).for(role({ tools: ["WriteFile"], writePaths: ["docs/**"] }));
    const w = reg.find("WriteFile")!;
    const ok = await w.preview!({ path: "/p/docs/x.md", content: "c" });
    expect(ok).toMatchObject({ kind: "file", path: "docs/x.md" });
    await expect(w.preview!({ path: "/p/src/x.ts", content: "c" })).rejects.toThrow(/outside this role's writePaths/);
    await expect(w.preview!({ path: "/etc/passwd", content: "c" })).rejects.toThrow(/outside the project/);
    await expect(w.preview!({ path: "../out.txt", content: "c" })).rejects.toThrow(/outside the project/);
    await expect(w.preview!({ path: "/p/.git/config", content: "c" })).rejects.toThrow(/path denied/);
  });

  it("unrestricted roles accept absolute in-workspace write paths", async () => {
    const { host } = fakeHost({ "src/x.ts": "c" });
    const paths = await ProjectPaths.forProject(host);
    const reg = projectTools(host, paths).for(role({ tools: ["WriteFile"], writePaths: [] }));
    await expect(reg.find("WriteFile")!.preview!({ path: "/p/src/x.ts", content: "c" })).resolves.toBeTruthy();
  });

  it("a double-guarded registry stays fenced", async () => {
    const { host } = fakeHost({ "src/app.ts": "code" });
    const paths = await ProjectPaths.forProject(host);
    const all = projectTools(host, paths);
    const reg = all.for(role({ tools: ["WriteFile", "GenerateImage"], writePaths: [] })).for(role({ tools: ["WriteFile", "GenerateImage"], writePaths: ["docs/**"] }));
    await expect(reg.find("WriteFile")!.preview!({ path: "src/x.ts", content: "c" })).rejects.toThrow(/outside this role's writePaths/);
    await expect(reg.find("GenerateImage")!.preview!({ path: "src/x.svg", prompt: "p" })).rejects.toThrow(/outside this role's writePaths/);
  });

  it("does not wrap non-path tools", async () => {
    const reg = (await mk()).for(role({ tools: ["RunTerminal"], writePaths: ["docs/**"] }));
    expect(reg.find("RunTerminal")).toBeDefined();
  });
});
