import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findViolations, forbiddenFindings, moduleOf, sizeFindings, softFindings } from "./check-boundaries.mjs";

const cfg = { map: [["a.ts", "low"], ["b/", "high"]], appLayer: 9, maxLines: 3 };
const layers = { low: 1, high: 2 };

test("moduleOf: exact, prefix, default app", () => {
  assert.equal(moduleOf("a.ts", cfg.map), "low");
  assert.equal(moduleOf("b/x.ts", cfg.map), "high");
  assert.equal(moduleOf("zzz.ts", cfg.map), "app");
});
test("downward import ok; upward import and oversize file flagged", () => {
  assert.deepEqual(findViolations({ "b/x.ts": 'import {a} from "../a.js";', "a.ts": "x" }, cfg, layers), []);
  const v = findViolations({ "a.ts": 'import {x} from "./b/x.js";\n\n\n\n', "b/x.ts": "" }, cfg, layers);
  assert.deepEqual(v, ["import a.ts -> high", "size a.ts"]);
});
test("same-module import is fine", () => {
  assert.deepEqual(findViolations({ "b/x.ts": 'import {y} from "./y.js";', "b/y.ts": "" }, cfg, layers), []);
});

const lines = (n) => Array(n).fill("x").join("\n");
test("sizeFindings: under soft passes, soft-to-hard warns, over hard fails", () => {
  const r = sizeFindings({ "ok.ts": lines(3), "edge.ts": lines(5), "long.ts": lines(6), "huge.ts": lines(11) }, 5, 10);
  assert.deepEqual(r.warn, ["long.ts (6)"]);
  assert.deepEqual(r.fail, ["size huge.ts"]);
});
test("sizeFindings: exactly at hard limit is a warning, not a failure", () => {
  const r = sizeFindings({ "a.ts": lines(10) }, 5, 10);
  assert.deepEqual(r, { warn: ["a.ts (10)"], fail: [] });
});
test("sizeFindings: .kt warns like .ts, under-limit .kt is silent", () => {
  const r = sizeFindings({ "a.ts": lines(6), "b.kt": lines(6), "ok.kt": lines(5) }, 5, 10);
  assert.deepEqual(r.warn, ["a.ts (6)", "b.kt (6)"]);
  assert.deepEqual(r.fail, []);
});

test("softFindings: listed long paths pass; an unlisted long path is reported", () => {
  const allow = [{ path: "a.ts" }, { path: "b.kt" }];
  assert.deepEqual(softFindings(["a.ts", "b.kt"], allow), { unlisted: [], stale: [] });
  assert.deepEqual(softFindings(["a.ts", "b.kt", "c.ts"], allow), { unlisted: ["c.ts"], stale: [] });
});
test("softFindings: a listed path under the soft limit and a missing entry are stale", () => {
  assert.deepEqual(softFindings(["a.ts"], [{ path: "a.ts" }, { path: "gone.ts" }]), { unlisted: [], stale: ["gone.ts"] });
  assert.deepEqual(softFindings([], [{ path: "gone.kt" }]), { unlisted: [], stale: ["gone.kt"] });
});
test("softFindings: empty or absent softAllow reports every warning", () => {
  assert.deepEqual(softFindings(["a.ts", "b.kt"], []), { unlisted: ["a.ts", "b.kt"], stale: [] });
  assert.deepEqual(softFindings(["a.ts"], undefined), { unlisted: ["a.ts"], stale: [] });
});

const here = dirname(fileURLToPath(import.meta.url));
test("integration: over-soft files need softAllow; stale entries fail; --update cannot absorb", (t) => {
  const root = mkdtempSync(join(tmpdir(), "boundaries-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "packages/core/src"), { recursive: true });
  copyFileSync(join(here, "check-boundaries.mjs"), join(root, "scripts/check-boundaries.mjs"));
  mkdirSync(join(root, "scripts/lib"));
  copyFileSync(join(here, "lib/walk.mjs"), join(root, "scripts/lib/walk.mjs"));
  copyFileSync(join(here, "layers.json"), join(root, "scripts/layers.json"));
  const cfg = JSON.parse(readFileSync(join(here, "boundaries.json"), "utf8"));
  const allow = [{ path: "hosts/fake/src/Kept.kt", reason: "fixture" }];
  const put = (rel, n) => { const p = join(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, lines(n)); };
  const run = (args = []) => spawnSync(process.execPath, [join(root, "scripts/check-boundaries.mjs"), ...args], { cwd: root, encoding: "utf8" });
  const writeCfg = (softAllow) => writeFileSync(join(root, "scripts/boundaries.json"), JSON.stringify({ ...cfg, softAllow }, null, 2));

  for (const { path } of allow) put(path, cfg.softLines + 1);
  writeCfg(allow);
  assert.equal(run().status, 0, "seeded softAllow list passes");

  put(allow[0].path, cfg.softLines);
  const stale = run();
  assert.equal(stale.status, 1);
  assert.ok(stale.stderr.split(/\r?\n/).includes(`stale-softAllow ${allow[0].path}`));
  put(allow[0].path, cfg.softLines + 1);

  put("modules/fake/src/newFile.ts", cfg.softLines + 1);
  const grown = run();
  assert.equal(grown.status, 1);
  assert.match(grown.stderr, /^soft modules\/fake\/src\/newFile\.ts$/m);

  const update = run(["--update"]);
  assert.equal(update.status, 1, "--update does not absorb a soft finding");
  assert.deepEqual(JSON.parse(readFileSync(join(root, "scripts/boundaries.baseline.json"), "utf8")), []);

  writeCfg(allow.slice(1));
  const dropped = run();
  assert.equal(dropped.status, 1, "removing a listed entry fails");
  assert.ok(dropped.stderr.split(/\r?\n/).includes(`soft ${allow[0].path}`));
});

const rule = { id: "raw", pattern: "modelCaps\\??\\.?\\[", allow: ["modules/models/", "keep.ts"] };
test("forbiddenFindings: flags a raw read outside the allow-list, with or without optional chaining", () => {
  const files = { "modules/x/a.ts": "c.modelCaps?.[m]?.vision", "modules/y/b.ts": "c.modelCaps[m]", "modules/z/c.ts": "capsFor(c, m).vision" };
  assert.deepEqual(forbiddenFindings(files, [rule]), ["forbidden modules/x/a.ts [raw]", "forbidden modules/y/b.ts [raw]"]);
});
test("forbiddenFindings: allow-listed prefixes and exact files pass; no rules or no matches give nothing", () => {
  const files = { "modules/models/caps.ts": "c.modelCaps?.[m]", "keep.ts": "c.modelCaps[m] = 1" };
  assert.deepEqual(forbiddenFindings(files, [rule]), []);
  assert.deepEqual(forbiddenFindings({ "a.ts": "c.modelCaps?.[m]" }, undefined), []);
  assert.deepEqual(forbiddenFindings({ "a.ts": "modelCapsX" }, [rule]), []);
});
