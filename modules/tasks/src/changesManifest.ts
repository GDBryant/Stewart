import { createHash } from "node:crypto";
import { UNAVAILABLE, type Baseline, type Ctx } from "./changesTypes.js";

// ---- manifest tracker -----------------------------------------------------

const SKIP = /^(\.git|\.stewart|\.claude|node_modules|dist|build|out|target|\.venv|venv|__pycache__|\.idea|\.gradle|\.next)\//;

const MAX_FILES = 2000;
const MAX_BYTES = 20 * 1024 * 1024;
/** Both hosts cap `files.list` at 20000 entries; exactly the cap reads as truncated. */
const LIST_CAP = 20_000;

function sha256(base64: string): string {
  return createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");
}

const manifestPath = (c: Ctx, id: string) => `${c.dir}/${id}.json`;

export async function manRead(c: Ctx, id: string, path: string): Promise<string | undefined> {
  let manifest: { files: Record<string, string> };
  try {
    manifest = JSON.parse((await c.host.files.read(manifestPath(c, id))).content) as { files: Record<string, string> };
  } catch {
    return undefined;
  }
  const sha = manifest.files?.[path];
  if (!sha) return undefined;
  return Buffer.from((await c.host.files.readBinary(`${c.blobs}/${sha}`)).base64, "base64").toString("utf8");
}

async function scan(c: Ctx): Promise<Record<string, string> | Baseline> {
  const raw = await c.host.files.list(".");
  if (raw.length >= LIST_CAP) return UNAVAILABLE(`file listing capped at ${LIST_CAP}`);
  const names = raw.filter((f) => !SKIP.test(f) && !c.ignored(f));
  if (names.length > MAX_FILES) return UNAVAILABLE(`more than ${MAX_FILES} files`);
  let bytes = 0;
  for (const f of names) bytes += (await c.host.files.stat(f)).size;
  if (bytes > MAX_BYTES) return UNAVAILABLE(`more than ${MAX_BYTES} bytes of files`);
  const out: Record<string, string> = {};
  for (const f of names) out[f] = sha256((await c.host.files.readBinary(f)).base64);
  return out;
}

export async function manBegin(c: Ctx): Promise<Baseline> {
  const m = await scan(c);
  if ("kind" in m) return m as Baseline;
  for (const [f, sha] of Object.entries(m)) {
    const blob = `${c.blobs}/${sha}`;
    if (!(await c.host.files.exists(blob))) await c.host.files.writeBinary(blob, (await c.host.files.readBinary(f)).base64);
  }
  const existing = (await c.host.files.exists(c.dir)) ? (await c.host.files.list(c.dir)).filter((x) => /(^|\/)base-\d+\.json$/.test(x)).length : 0;
  const id = `base-${existing + 1}`;
  await c.host.files.writeAtomic(manifestPath(c, id), JSON.stringify({ files: m }));
  return { id, kind: "manifest" };
}

/** Read and validate a baseline manifest; a missing, corrupt or wrongly-shaped file is a clear error, not a crash. */
async function readManifest(c: Ctx, id: string): Promise<{ files: Record<string, string> }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse((await c.host.files.read(manifestPath(c, id))).content);
  } catch (e) {
    throw new Error(`change manifest ${id} is unreadable or not valid JSON: ${e instanceof Error ? e.message : e}`);
  }
  const files = (parsed as { files?: unknown } | null)?.files;
  if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error(`change manifest ${id} is invalid: missing files map`);
  return { files: files as Record<string, string> };
}

export async function manDiff(c: Ctx, id: string): Promise<string[] | undefined> {
  const manifest = await readManifest(c, id);
  const now = await scan(c);
  if ("kind" in now) return undefined;
  const out = new Set<string>();
  for (const [f, sha] of Object.entries(now)) if (manifest.files[f] !== sha) out.add(f);
  for (const f of Object.keys(manifest.files)) if (!(f in now)) out.add(f);
  return [...out].sort();
}

export async function manRestore(c: Ctx, id: string): Promise<{ restored: string[]; deleted: string[] }> {
  const manifest = await readManifest(c, id);
  const now = await scan(c);
  if ("kind" in now) throw new Error(`change tracking unavailable: ${now.reason}`);
  const current = now;
  const restored: string[] = [];
  const deleted: string[] = [];
  for (const f of Object.keys(current)) {
    if (SKIP.test(f) || c.ignored(f)) continue;
    if (!(f in manifest.files)) {
      await c.host.files.delete(f);
      deleted.push(f);
    }
  }
  for (const [f, sha] of Object.entries(manifest.files)) {
    if (current[f] === sha) continue;
    await c.host.files.writeBinary(f, (await c.host.files.readBinary(`${c.blobs}/${sha}`)).base64);
    restored.push(f);
  }
  return { restored: restored.sort(), deleted: deleted.sort() };
}
