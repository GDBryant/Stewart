// Shared source walker for scripts/check-*.mjs: one SKIP set, one test-file exclusion.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const SKIP = new Set(["node_modules", "dist", "build", "coverage", "test", "tests", ".gradle"]);
export const TEST_FILE = /\.(test|spec|d)\.(ts|tsx)$/;

// Recursively reads files whose path matches `ext` (and not TEST_FILE) into acc[relPath] = text.
export function walk(dir, base, acc = {}, ext = /\.ts$/) {
  for (const e of readdirSync(dir)) {
    if (SKIP.has(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, base, acc, ext);
    else if (ext.test(p) && !TEST_FILE.test(p)) acc[relative(base, p)] = readFileSync(p, "utf8");
  }
  return acc;
}
