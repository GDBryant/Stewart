import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { walk, SKIP, TEST_FILE } from "./lib/walk.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "walk-"));
  const put = (rel) => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), "x"); };
  for (const f of ["a.ts", "sub/b.ts", "a.testing.ts", "node_modules/n.ts", "dist/d.ts", "x.test.ts", "y.d.ts", "z.spec.tsx", "w.tsx", "src/c.spec.ts"]) put(f);
  return root;
}

test("walk finds .ts and skips node_modules, dist, test/spec/d files", () => {
  const root = fixture();
  try {
    const keys = Object.keys(walk(root, root)).sort();
    assert.deepEqual(keys, ["a.testing.ts", "a.ts", "sub/b.ts"].sort());
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("walk honours a custom extension and still excludes test files", () => {
  const root = fixture();
  try {
    const keys = Object.keys(walk(root, root, {}, /\.tsx?$/)).sort();
    assert.deepEqual(keys, ["a.testing.ts", "a.ts", "sub/b.ts", "w.tsx"].sort());
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("test-file regex matches test/spec/d files but not a.testing.ts", () => {
  assert.equal(TEST_FILE.test("x.test.ts"), true);
  assert.equal(TEST_FILE.test("z.spec.tsx"), true);
  assert.equal(TEST_FILE.test("y.d.ts"), true);
  assert.equal(TEST_FILE.test("a.testing.ts"), false);
  assert.equal(SKIP.has("node_modules"), true);
});
