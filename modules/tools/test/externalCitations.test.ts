import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeHost, type HostPort } from "@stewart/kernel";
import { ProjectPaths } from "../src/projectPaths.js";

const dirs: string[] = [];

async function tmp(): Promise<string> {
  const d = await fsp.mkdtemp(path.join(os.tmpdir(), "stewart-cites-"));
  dirs.push(d);
  return d;
}

afterEach(async () => {
  while (dirs.length) await fsp.rm(dirs.pop()!, { recursive: true, force: true });
});

async function walk(absDir: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fsp.readdir(absDir, { withFileTypes: true })) {
    const shown = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(path.join(absDir, e.name), shown)));
    else out.push(shown);
  }
  return out;
}

function realFiles(ws: string): HostPort["files"] {
  const abs = (p: string) => (path.isAbsolute(p) ? p : path.join(ws, p));
  return {
    read: async (p) => ({ content: await fsp.readFile(abs(p), "utf8") }),
    readBack: async (p) => fsp.readFile(abs(p), "utf8"),
    exists: async (p) => fsp.stat(abs(p)).then(() => true, () => false),
    list: async (dir) => walk(abs(dir), dir === "." ? "" : dir),
    stat: async (p) => ({ size: (await fsp.stat(abs(p))).size }),
    readBinary: async (p) => {
      const b = await fsp.readFile(abs(p));
      return { base64: b.toString("base64"), size: b.byteLength };
    },
    writeBinary: async (p, b64) => void (await fsp.writeFile(abs(p), Buffer.from(b64, "base64"))),
    edit: async () => ({ applied: true as const }),
    writeAtomic: async (p, c) => void (await fsp.writeFile(abs(p), c)),
    appendLine: async () => {},
    readLines: async () => [],
    delete: async () => {},
  };
}

async function setup(files: Record<string, string>, readRoots: string[] = []) {
  const ws = await tmp();
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(ws, rel);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, content);
  }
  const h = fakeHost({});
  h.host.workspace.roots = async () => [ws];
  h.host.files = realFiles(ws);
  const paths = await ProjectPaths.forProject(h.host, { readRoots });
  return { ws, paths };
}

describe("resolveExternalCitation", () => {
  it("finds a root node_modules citation", async () => {
    const { ws, paths } = await setup({ "node_modules/zod/lib/x.js": "x" });
    expect(await paths.resolveExternalCitation("zod/lib/x.js")).toBe(path.join(ws, "node_modules/zod/lib/x.js"));
  });
  it("finds nested node_modules only through a near ancestor", async () => {
    const files = { "packages/a/node_modules/zod/lib/x.js": "x" };
    const { ws, paths } = await setup(files);
    expect(await paths.resolveExternalCitation("zod/lib/x.js")).toBeNull();
    expect(await paths.resolveExternalCitation("zod/lib/x.js", ["packages/a"])).toBe(path.join(ws, "packages/a/node_modules/zod/lib/x.js"));
  });
  it("prefers the deepest near ancestor over the root package", async () => {
    const files = {
      "node_modules/zod/lib/x.js": "root",
      "packages/a/node_modules/zod/lib/x.js": "nested",
    };
    const { ws, paths } = await setup(files);
    expect(await paths.resolveExternalCitation("zod/lib/x.js", ["packages", "packages/a"])).toBe(path.join(ws, "packages/a/node_modules/zod/lib/x.js"));
  });
  it("skips unsafe or denied near entries", async () => {
    const files = { ".git/node_modules/zod/lib/x.js": "x" };
    const { paths } = await setup(files);
    expect(await paths.resolveExternalCitation("zod/lib/x.js", ["../x", ".git"])).toBeNull();
  });
  it("finds a file relative to a configured read root", async () => {
    const ext = await tmp();
    const canon = await fsp.realpath(ext);
    await fsp.writeFile(path.join(ext, "ref.ts"), "x");
    const { paths } = await setup({}, [ext]);
    expect(await paths.resolveExternalCitation("ref.ts")).toBe(`${canon}/ref.ts`);
  });
  it("finds an absolute read-root citation with its leading slash removed", async () => {
    const ext = await tmp();
    const canon = await fsp.realpath(ext);
    await fsp.writeFile(path.join(ext, "ref.ts"), "x");
    const { paths } = await setup({}, [ext]);
    expect(await paths.resolveExternalCitation(`${canon.slice(1)}/ref.ts`)).toBe(`${canon}/ref.ts`);
  });
  it("rejects a symlink that escapes the configured read root", async () => {
    const ext = await tmp();
    const outside = await tmp();
    await fsp.writeFile(path.join(outside, "secret.ts"), "s");
    await fsp.symlink(path.join(outside, "secret.ts"), path.join(ext, "link.ts"));
    const { paths } = await setup({}, [ext]);
    expect(await paths.resolveExternalCitation("link.ts")).toBeNull();
  });
  it("rejects unsafe tokens", async () => {
    const { paths } = await setup({ "node_modules/zod/lib/x.js": "x" });
    expect(await paths.resolveExternalCitation("../zod/lib/x.js")).toBeNull();
    expect(await paths.resolveExternalCitation("zod//lib/x.js")).toBeNull();
    expect(await paths.resolveExternalCitation("zod\\lib\\x.js")).toBeNull();
  });
  it("returns null without node_modules or readRoots hits", async () => {
    const { paths } = await setup({ "src/a.ts": "x" });
    expect(await paths.resolveExternalCitation("zod/lib/x.js")).toBeNull();
  });
  it("returns null for a dot workspace base", async () => {
    const h = fakeHost({ "node_modules/zod/lib/x.js": "x" }, { roots: ["."] });
    const paths = await ProjectPaths.forProject(h.host);
    expect(await paths.resolveExternalCitation("zod/lib/x.js")).toBeNull();
  });
});
