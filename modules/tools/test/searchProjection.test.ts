import { describe, expect, it } from "vitest";
import { fakeHost, type TextFormat, type TextProjection } from "@stewart/kernel";
import type { RoleDef } from "@stewart/config";
import { projectTools } from "../src/builtins.js";
import { ProjectPaths } from "../src/projectPaths.js";
import { formatForPath, projectLabel, UNINSPECTABLE_MESSAGE } from "../src/textScan.js";

const sig = new AbortController().signal;
const MARK = "[Stewart: secret redacted]";

const KEY_FILE = [
  "const a = 1;",
  "const pem = `",
  "-----BEGIN PRIVATE KEY-----",
  "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7syntheticbodyAAA",
  "syntheticSecondBodyLineQQQ",
  "-----END PRIVATE KEY-----",
  "`;",
  "const b = 2;",
].join("\n");

/**
 * Whole-text fake: a key body line is redacted only when its BEGIN header is in the same input, so a
 * per-line or windowed projection would leak the body. `ghp_` tokens are redacted anywhere.
 */
function fakeProjector(seen: { text: string; format: TextFormat }[] = []) {
  return (text: string, format: TextFormat): TextProjection => {
    seen.push({ text, format });
    let inBlock = false;
    let count = 0;
    const out = text.split("\n").map((line) => {
      if (line.includes("-----BEGIN")) inBlock = true;
      const hit = inBlock || line.includes("ghp_");
      if (line.includes("-----END")) inBlock = false;
      if (!hit) return line;
      count++;
      return MARK;
    });
    return count ? { status: "redacted", text: out.join("\n"), count, kinds: ["private key"] } : { status: "clean", text, kinds: [] };
  };
}

async function setup(files: Record<string, string>) {
  const h = fakeHost(files);
  const paths = await ProjectPaths.forProject(h.host);
  return { reg: projectTools(h.host, paths), files: h.files, setProcHandler: h.setProcHandler };
}

describe("Search with projectText", () => {
  it("redacts a hit inside a key block body even when the header is outside the returned window", async () => {
    const { reg } = await setup({ "k.ts": KEY_FILE });
    const seen: { text: string; format: TextFormat }[] = [];
    const out = await reg.find("Search")!.execute({ query: "synthetic", path: "k.ts", max_results: 1 }, null, sig, { projectText: fakeProjector(seen) });
    expect(seen[0]).toEqual({ text: KEY_FILE, format: "source" });
    expect(out).not.toMatch(/MIIE|syntheticSecond|synthetic/);
    expect(out).toBe("no matches");
  });

  it("numbers a redacted body line correctly in a broad windowed search", async () => {
    const { reg } = await setup({ "k.ts": KEY_FILE });
    const out = await reg.find("Search")!.execute({ query: "^(MIIE|const b)", regex: true, path: "k.ts" }, null, sig, { projectText: fakeProjector() });
    expect(out).toBe("k.ts:8: const b = 2;");
    const window = await reg.find("Search")!.execute({ query: ".", regex: true, path: "k.ts", max_results: 4 }, null, sig, { projectText: fakeProjector() });
    expect(window).toBe(`k.ts:1: const a = 1;\nk.ts:2: const pem = \`\nk.ts:3: ${MARK}\nk.ts:4: ${MARK}\n[4 more]`);
  });

  it("leaves clean files unchanged, identical to the unprojected result", async () => {
    const files = { "a.ts": "foo\nbar", "b.ts": "foo2", "c.env": "foo=1" };
    const { reg } = await setup(files);
    const t = reg.find("Search")!;
    const base = await t.execute({ query: "foo" }, null, sig);
    expect(await t.execute({ query: "foo" }, null, sig, { projectText: fakeProjector() })).toBe(base);
    expect(base).toBe("a.ts:1: foo\nb.ts:1: foo2\nc.env:1: foo=1");
  });

  it("is byte-for-byte the baseline and never consults a projector when projectText is undefined", async () => {
    const { reg } = await setup({ "k.ts": KEY_FILE });
    const t = reg.find("Search")!;
    const out = await t.execute({ query: "synthetic", path: "k.ts" }, null, sig, {});
    expect(out).toBe(`k.ts:4: ${KEY_FILE.split("\n")[3]}\nk.ts:5: syntheticSecondBodyLineQQQ`);
    expect(await t.execute({ query: "synthetic", path: "k.ts" }, null, sig)).toBe(out);
  });

  it("does not project files without a raw candidate line", async () => {
    const { reg } = await setup({ "a.ts": "foo", "b.ts": "nothing" });
    const seen: { text: string; format: TextFormat }[] = [];
    await reg.find("Search")!.execute({ query: "foo" }, null, sig, { projectText: fakeProjector(seen) });
    expect(seen.map((s) => s.text)).toEqual(["foo", "a.ts"]);
  });

  it("redacts an unsafe filename label", async () => {
    const { reg } = await setup({ "ghp_token.txt": "needle" });
    const out = await reg.find("Search")!.execute({ query: "needle" }, null, sig, { projectText: fakeProjector() });
    expect(out).toBe(`${MARK}:1: needle`);
    expect(out).not.toContain("ghp_");
  });

  it("fails closed with a fixed message when a file is uninspectable", async () => {
    const { reg } = await setup({ "a.ts": "needle", "secret-name.ts": "needle" });
    const projectText = (): TextProjection => ({ status: "uninspectable", reason: "budget" });
    const err = await reg.find("Search")!.execute({ query: "needle" }, null, sig, { projectText }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(UNINSPECTABLE_MESSAGE);
  });

  it("fails closed when only the label is uninspectable", async () => {
    const { reg } = await setup({ "a.ts": "needle" });
    const projectText = (text: string, format: TextFormat): TextProjection =>
      format === "unknown" ? { status: "uninspectable", reason: "budget" } : { status: "clean", text, kinds: [] };
    await expect(reg.find("Search")!.execute({ query: "needle" }, null, sig, { projectText })).rejects.toThrow(UNINSPECTABLE_MESSAGE);
  });

  it("projects through the Grep alias", async () => {
    const { reg } = await setup({ "k.ts": KEY_FILE });
    const r = reg.resolve({ id: "1", name: "Grep", arguments: { pattern: "QQQ$" } });
    if (!("call" in r)) throw new Error("alias did not resolve");
    const out = await reg.find(r.call.name)!.execute(r.call.arguments as never, null, sig, { projectText: fakeProjector() });
    expect(out).toBe("no matches");
  });
});

describe("role-filtered registry forwards projectText", () => {
  const role = { id: "r", enabled: true, skills: [], tools: ["ReadFile", "Search"], writePaths: [], turnBudget: 25 } as RoleDef;

  it("redacts ReadFile and Search through ToolRegistry.for", async () => {
    const { reg } = await setup({ "k.ts": KEY_FILE });
    const scoped = reg.for(role);
    const read = await scoped.find("ReadFile")!.execute({ path: "k.ts", start_line: 4, end_line: 4 }, null, sig, { projectText: fakeProjector() });
    expect(read).toBe(`4: ${MARK}`);
    const hit = await scoped.find("Search")!.execute({ query: "^MIIE", regex: true }, null, sig, { projectText: fakeProjector() });
    expect(hit).toBe("no matches");
  });

  it("keeps raw output through ToolRegistry.for without a projector", async () => {
    const { reg } = await setup({ "k.ts": KEY_FILE });
    const read = await reg.for(role).find("ReadFile")!.execute({ path: "k.ts", start_line: 5, end_line: 5 }, null, sig);
    expect(read).toBe("5: syntheticSecondBodyLineQQQ");
  });
});

describe("excerpt tools without full source context", () => {
  // Documented limit: RunTerminal and GetDiff return only the excerpt they produced; they do not consult
  // projectText. The engine projects the completed result text, i.e. only what is available.
  it("RunTerminal passes command output through unchanged; projection happens on the available excerpt downstream", async () => {
    const { reg, setProcHandler } = await setup({});
    setProcHandler((_argv, onData) => {
      onData("syntheticSecondBodyLineQQQ\n");
      return { code: 0 };
    });
    const t = reg.find("RunTerminal")!;
    const seen: { text: string; format: TextFormat }[] = [];
    const p = await t.preview!({ command: "tail -n1 k.pem" });
    const out = await t.execute({ command: "tail -n1 k.pem" }, p, sig, { projectText: fakeProjector(seen) });
    expect(out).toBe("exit code: 0\nsyntheticSecondBodyLineQQQ\n");
    expect(seen).toEqual([]);
    expect(fakeProjector()(out as string, "unknown").status).toBe("clean");
  });

  it("GetDiff does not consult projectText", async () => {
    const { reg, setProcHandler } = await setup({ "a.ts": "x" });
    setProcHandler((_argv, onData) => {
      onData("+syntheticSecondBodyLineQQQ\n");
      return { code: 0 };
    });
    const seen: { text: string; format: TextFormat }[] = [];
    const out = await reg.find("GetDiff")!.execute({ path: "a.ts" }, null, sig, { projectText: fakeProjector(seen) });
    expect(out).toContain("+syntheticSecondBodyLineQQQ");
    expect(seen).toEqual([]);
  });
});

describe("textScan helpers", () => {
  it("chooses formats from the path", () => {
    expect(formatForPath(".env")).toBe("env");
    expect(formatForPath("cfg/.env.local")).toBe("env");
    expect(formatForPath("a/b.YML")).toBe("yaml");
    expect(formatForPath("x.ts")).toBe("source");
    expect(formatForPath("Makefile")).toBe("unknown");
  });

  it("projectLabel passes through without a projector and projects with one", () => {
    expect(projectLabel("ghp_x")).toBe("ghp_x");
    expect(projectLabel("plain", { projectText: fakeProjector() })).toBe("plain");
    expect(projectLabel("ghp_x", { projectText: fakeProjector() })).toBe(MARK);
  });
});
