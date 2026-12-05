import type { Evidence, RunCheckArgs } from "./checkTypes.js";
import { JSON_BLOCK, scopeOf, structuredCitePaths } from "./healthContract.js";
import { ancestorsOf, segmentMatch, splitEnumeration, unsafeToken } from "./citeResolve.js";

const CITATION = /[A-Za-z0-9_][A-Za-z0-9_.\-/]*\.[A-Za-z0-9]{1,12}(?::\d+)?/g;
const PROPOSED = /proposed:[\s`"'*_]*$/i;
const PROBE_CAP = 64;

interface Citation {
  path: string;
  line?: number;
  slashed: boolean;
  proposed: boolean;
}

interface CiteCtx {
  host: RunCheckArgs["host"];
  exists: (p: string) => Promise<boolean>;
  known: string[];
  matchable: string[];
  external?: RunCheckArgs["externalCite"];
}

function isProposed(prose: string, index: number): boolean {
  return PROPOSED.test(prose.slice(Math.max(0, index - 32), index));
}

function parseCitation(raw: string, index: number, prose: string): Citation {
  const at = raw.lastIndexOf(":");
  const hasLine = at >= 0 && /^\d+$/.test(raw.slice(at + 1));
  const path = hasLine ? raw.slice(0, at) : raw;
  return { path, line: hasLine ? Number(raw.slice(at + 1)) : undefined, slashed: path.includes("/"), proposed: isProposed(prose, index) };
}

function citations(prose: string): Citation[] {
  const byRaw = new Map<string, Citation>();
  for (const m of prose.matchAll(CITATION)) {
    const c = parseCitation(m[0], m.index ?? 0, prose);
    const prev = byRaw.get(m[0]);
    byRaw.set(m[0], prev ? { ...c, proposed: prev.proposed && c.proposed } : c);
  }
  return [...byRaw.values()];
}

function memoExists(host: RunCheckArgs["host"]): (p: string) => Promise<boolean> {
  const memo = new Map<string, Promise<boolean>>();
  return (p) => {
    let hit = memo.get(p);
    if (!hit) {
      hit = host.files.exists(p).catch(() => false);
      memo.set(p, hit);
    }
    return hit;
  };
}

async function lineOk(host: RunCheckArgs["host"], p: string, line: number | undefined): Promise<boolean> {
  if (line === undefined) return true;
  if (line < 1) return false;
  try {
    const r = await host.files.read(p);
    return line <= r.content.split("\n").length;
  } catch {
    return false;
  }
}

async function anyLineOk(host: RunCheckArgs["host"], paths: string[], line: number | undefined): Promise<boolean> {
  if (line === undefined) return true;
  for (const p of paths) if (await lineOk(host, p, line)) return true;
  return false;
}

function cited(path: string, line?: number): Evidence {
  return { code: "cited", ok: true, detail: `cited: ${path}${line !== undefined ? `:${line}` : ""}` };
}

function badLine(c: Citation): Evidence {
  return { code: "citation_bad_line", ok: false, detail: `bad line citation: ${c.path}:${c.line}` };
}

function missing(token: string, candidates?: string[]): Evidence {
  const shown = candidates?.slice(0, 5).join(", ");
  const suffix = candidates && candidates.length > 5 ? ", …" : "";
  return candidates?.length
    ? { code: "citation_missing", ok: false, detail: `ambiguous citation: ${token} (${shown}${suffix})`, cite: { token, candidates: candidates.slice(0, 5) } }
    : { code: "citation_missing", ok: false, detail: `missing citation: ${token}`, cite: { token } };
}

async function directEvidence(c: Citation, host: RunCheckArgs["host"], exists: (p: string) => Promise<boolean>): Promise<Evidence | null> {
  if (!(await exists(c.path))) return null;
  return (await lineOk(host, c.path, c.line)) ? cited(c.path, c.line) : badLine(c);
}

async function existingPaths(paths: string[], exists: (p: string) => Promise<boolean>): Promise<string[]> {
  const out: string[] = [];
  for (const p of [...new Set(paths)]) if (await exists(p)) out.push(p);
  return out;
}

/** Row 3 resolver, shared with checkHealth. */
export async function remount(token: string, known: string[], exists: (p: string) => Promise<boolean>): Promise<string[]> {
  const out = new Set(known.filter((k) => segmentMatch(token, k)));
  for (const prefix of ancestorsOf(known).slice(0, PROBE_CAP)) {
    const candidate = `${prefix}/${token}`;
    if (await exists(candidate)) out.add(candidate);
  }
  return [...out].sort();
}

async function shortformEvidence(c: Citation, ctx: CiteCtx): Promise<Evidence | null> {
  const matches = ctx.matchable.filter((k) => segmentMatch(c.path, k));
  if (!matches.length) return null;
  if (!(await anyLineOk(ctx.host, matches, c.line))) return badLine(c);
  return { code: "citation_shortform", ok: true, detail: `cited: ${c.path} → ${matches[0]}`, cite: { token: c.path, resolved: matches[0] } };
}

async function remountEvidence(c: Citation, ctx: CiteCtx): Promise<Evidence | null> {
  const candidates = await remount(c.path, ctx.known, ctx.exists);
  if (!candidates.length) return null;
  if (candidates.length > 1) return missing(c.path, candidates);
  const resolved = candidates[0];
  if (!(await lineOk(ctx.host, resolved, c.line))) return badLine(c);
  return { code: "citation_remounted", ok: true, detail: `cited: ${c.path} → ${resolved} (remounted)`, cite: { token: c.path, resolved } };
}

async function externalEvidence(c: Citation, ctx: CiteCtx): Promise<Evidence | null> {
  if (!ctx.external) return null;
  try {
    const r = await ctx.external(c.path, ancestorsOf(ctx.known).slice(0, PROBE_CAP));
    if (!r) return null;
    return r.status === "allow"
      ? { code: "citation_external_granted", ok: true, detail: `cited (external, approved): ${c.path} → ${r.abs}`, cite: { token: c.path, resolved: r.abs } }
      : { code: "citation_external_denied", ok: false, detail: `external citation denied: ${c.path}`, cite: { token: c.path } };
  } catch {
    return null;
  }
}

async function resolveSlashed(c: Citation, ctx: CiteCtx): Promise<Evidence> {
  return (await shortformEvidence(c, ctx)) ?? (await remountEvidence(c, ctx)) ?? (await externalEvidence(c, ctx)) ?? missing(c.path);
}

async function enumerationEvidence(c: Citation, ctx: CiteCtx): Promise<Evidence[] | null> {
  const parts = splitEnumeration(c.path);
  if (!parts) return null;
  const out: Evidence[] = [];
  for (const part of parts) {
    const sub = { ...c, path: part, line: undefined, slashed: part.includes("/"), proposed: false };
    const direct = await directEvidence(sub, ctx.host, ctx.exists);
    if (direct) out.push(direct);
    else if (sub.slashed) out.push(await resolveSlashed(sub, ctx));
  }
  return out;
}

async function classify(c: Citation, ctx: CiteCtx): Promise<Evidence[]> {
  if (!c.slashed) return [];
  if (c.proposed) return [{ code: "citation_proposed", ok: true, detail: `proposed (not checked): ${c.path}`, cite: { token: c.path } }];
  if (unsafeToken(c.path)) return [missing(c.path)];
  return (await enumerationEvidence(c, ctx)) ?? [await resolveSlashed(c, ctx)];
}

function unique(paths: string[]): string[] {
  return [...new Set(paths)];
}

/** Citation evidence for one reply: direct paths first, then the missing-token classification pipeline. */
export async function checkCites(args: RunCheckArgs, out: Evidence[]): Promise<void> {
  const health = args.check.schema === "health";
  const prose = health ? args.input.reply.replace(JSON_BLOCK, "") : args.input.reply;
  const exists = memoExists(args.host);
  const remaining: Citation[] = [];
  const directSlashed: string[] = [];
  for (const c of citations(prose)) {
    const e = await directEvidence(c, args.host, exists);
    if (!e) remaining.push(c);
    else {
      out.push(e);
      if (c.slashed) directSlashed.push(c.path);
    }
  }
  const structured = await existingPaths(structuredCitePaths(args.input.reply, health), exists);
  const scope = await existingPaths((args.check.healthScope ?? []).map((s) => scopeOf(s).path), exists);
  const ctx: CiteCtx = {
    host: args.host,
    exists,
    known: unique([...directSlashed, ...structured, ...scope]),
    matchable: unique([...directSlashed, ...structured]),
    ...(args.externalCite ? { external: args.externalCite } : {}),
  };
  for (const c of remaining) out.push(...(await classify(c, ctx)));
}
