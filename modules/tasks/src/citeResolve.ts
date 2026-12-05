const EXT = /\.(?=[A-Za-z0-9]{1,12}$)(?![0-9]+$)[A-Za-z0-9]+$/;
const PROBE_DEPTH = (p: string) => p.split("/").length;

/** `..`/empty segment, backslash or drive prefix: never auto-resolved. */
export function unsafeToken(p: string): boolean {
  return p.includes("\\") || /^[A-Za-z]:\//.test(p) || p.split("/").some((s) => s === "" || s === "..");
}

/** Row 1. Cut after every non-final segment matching EXT; null when no non-final segment matches. */
export function splitEnumeration(p: string): string[] | null {
  const segments = p.split("/");
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < segments.length - 1; i++) {
    if (!EXT.test(segments[i])) continue;
    parts.push(segments.slice(start, i + 1).join("/"));
    start = i + 1;
  }
  if (!parts.length || start >= segments.length) return null;
  parts.push(segments.slice(start).join("/"));
  return parts;
}

/** Rows 2/3. Basenames equal and token directory segments are an ordered subsequence of full's directories. */
export function segmentMatch(token: string, full: string): boolean {
  const t = token.split("/");
  const f = full.split("/");
  if (t.length < 2 || f.length < 2 || t.at(-1) !== f.at(-1)) return false;
  const dirs = f.slice(0, -1);
  let at = 0;
  for (const part of t.slice(0, -1)) {
    at = dirs.indexOf(part, at) + 1;
    if (!at) return false;
  }
  return true;
}

/** Proper ancestor dirs of each path, deduped, deepest first, excluding the root. */
export function ancestorsOf(paths: string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    const segments = p.split("/");
    for (let end = segments.length - 1; end > 0; end--) out.add(segments.slice(0, end).join("/"));
  }
  out.delete("");
  return [...out].sort((a, b) => PROBE_DEPTH(b) - PROBE_DEPTH(a));
}
