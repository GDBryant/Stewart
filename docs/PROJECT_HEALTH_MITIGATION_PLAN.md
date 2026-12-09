# Project-Health Mitigation Plan

- **Date:** 2026-12-09 (interrogated by Claude Opus same day; v2 reflects §11)
- **Input report:** `docs/health_reports/2026-12-09-project-health.md` (9.6/10, Green; 392 files / 35,470 LOC; all project gates passing)
- **Method:** cited lines were re-verified against current source; the plan was then adversarially interrogated with Claude Opus (read-only) and every load-bearing claim in §11 re-verified live before being accepted. §11 is the source of truth wherever it disagrees with §1–§9.
- **Scope of this plan:** the auditor-verified medium findings, the cross-cutting themes that dominate the ~90 low findings, plus quick wins. All 12 project gates (check:layers/boundaries/cycles/tsrefs/docs/functions, typecheck, tests+coverage, build, gradle test/kover, e2e) currently pass — the plan must keep them green.

> ⚠️ **Read §11 (Opus interrogation, v2) first.** It corrects M1 (reversed), M2, M3, M4, M5, M6, and adds two high-severity process defects the audit missed. Several original items are REJECT/NO-OP.
> ⚠️ **Before executing:** create a branch off `main` — the working tree has uncommitted webview composer auto-grow edits (`packages/webview/src/Composer.tsx`, `styles.css`, `test/composerDraft.test.tsx`) that must not be folded into these commits.

## 0. Verified status of the medium findings

| # | Finding | Citation | Status after re-verification | Plan |
|---|---------|----------|------------------------------|------|
| M1 | `globToRegex` miscompiles `**/*.md` | `modules/roles-skills/src/roles.ts:11-18` | **FALSE POSITIVE** — live regex test: `**/*.md` → `^.*\/[^/]*\.md$`, which correctly rejects `foo.md` and accepts `a/b/foo.md` (see §8). The shipped documenter pattern is safe. | Regression test only (M1-T) |
| M2 | `modelsForChannel` raw `modelCaps` read | `packages/webview/src/SettingsView.tsx:49` | **CONFIRMED** — `Object.keys(ch?.modelCaps ?? {})` on the webview summary; the key is declared at `packages/webview/src/bridge.ts:62` | M2 |
| M3 | `.env` read twice in `resolveToken` (TOCTOU) | `packages/core/src/handlers/integrations.ts:90-97` | **CONFIRMED** — `readAtlassianEnv` reads `.env` at line 52; line 92 reads it again for the token | M3 |
| M4 | `FENCE_RE` is a `/g` regex used with `.test()` | `modules/atlassian/src/storage-xml.ts:14` | **CONFIRMED** — `/g` flag + `.test()` calls; stateful `lastIndex` hazard | M4 |
| M5 | double cast erasing `AgentDef` in `models.ts` | `packages/core/src/handlers/models.ts:219` | **CONFIRMED** (auditor-traced; cast at 219, consumer reads only `i.id`) | M5 |
| M6 | non-atomic image writes in history | `modules/session/src/history.ts:114` | **PARTIALLY CONFIRMED** — `storeImages` uses `writeBinary` (history.ts:114); the port doc (`modules/kernel/src/ports.ts:46`) claims atomic, but neither host implementation was confirmed atomic → keep as hardening | M6 |

---

## 1. M2 — Remove the raw `modelCaps` read in the webview (security-pattern / forbidden-rule)

**Why:** `check:boundaries` "forbidden pattern" rules exist precisely to stop raw `modelCaps` reads; this one is on the webview's `ChannelSummary` (a protocol-shaped object, not the YAML), so the gate doesn't catch it today, but it is the same class of violation and drifts when caps shape changes.

**Current code** (`packages/webview/src/SettingsView.tsx:45-50`):
```ts
export function modelsForChannel(
  channels: ChannelSummary[], tests: Record<string, { ok: boolean; models?: string[] }>, chId: string,
): string[] {
  const ch = channels.find((c) => c.id === chId);
  return [...new Set([...(tests[chId]?.ok ? tests[chId].models ?? [] : []), ...(ch?.extraModels ?? []), ...Object.keys(ch?.modelCaps ?? {})])];
}
```
The third source (`Object.keys(ch?.modelCaps)`) overlaps the first: `tests[chId].models` is populated from the same caps by the probe flow.

**Change:**
1. In `packages/webview/src/SettingsView.tsx` — drop the caps read:
   ```ts
   return [...new Set([...(tests[chId]?.ok ? tests[chId].models ?? [] : []), ...(ch?.extraModels ?? [])])];
   ```
2. Add a regression test asserting `modelsForChannel` no longer depends on `modelCaps` keys (feed a channel with `modelCaps: { foo: {} }` and no test results → expect `[]`; with `tests` ok → expect the tested models).
3. Optional hardening: in `scripts/check-boundaries.mjs`, extend the forbidden-pattern rule to the webview package (raw `modelCaps` reads in `packages/webview/src`) so this class of violation fails CI, matching AGENTS.md's "forbidden pattern rules, e.g. raw `modelCaps` reads".

**Files:** `packages/webview/src/SettingsView.tsx`, `packages/webview/test/*` (new/updated), `scripts/check-boundaries.mjs` (+ its fixture/test if the rule list is tested).

**Verification:** `pnpm -r typecheck`; `cd packages/webview && ./node_modules/.bin/vitest run`; `pnpm check:boundaries`.

**Risk/effort:** low / small. Watch: if `modelsForChannel` is used to seed a model picker before a probe has run, removing caps could empty the list — check the call site (`SettingsView` agents tab) and, if so, keep `extraModels` + tested models only (intended: no caps in webview).

---

## 2. M3 — Single `.env` read in `resolveToken` (TOCTOU)

**Why:** two separate `host.files.read(".env")` calls between the `hasToken` check and the token extraction; a file change in between yields inconsistent behavior (check passes, token differs/empty).

**Current code** (`packages/core/src/handlers/integrations.ts:80-98`): `resolveToken` calls `readAtlassianEnv(ctx)` (line 90, reads `.env`), then re-reads `.env` at line 92 to re-extract the token. `envImportFrom` already parses the token internally (line 69) but doesn't return it.

**Change:**
1. Extend `EnvImport` with `token?: string` and populate it in `envImportFrom` (line ~71-77): `...(token !== undefined ? { token } : {})`.
2. In `resolveToken`, replace the second read with:
   ```ts
   const env = await readAtlassianEnv(ctx);
   const t = env.token?.trim();
   if (!t) throw new Error(`no ${ENV_TOKEN} in .env`);
   return t;
   ```
3. Delete the now-dead second `host.files.read(".env")` block (lines 92-96).

**Files:** `packages/core/src/handlers/integrations.ts`, `packages/core/test/*` (the integrations tests that exercise `resolveToken`/`envImportFrom`).

**Verification:** `pnpm -r typecheck`; `cd packages/core && ./node_modules/.bin/vitest run`. Add a test that `resolveToken` calls `host.files.read` exactly once (mock count) and that the returned token equals the one `envImportFrom` parsed.

**Risk/effort:** low / small. Note: `envImportFrom` is also called in the "Import" preview path that intentionally does *not* surface the token to the UI — adding `token` to the struct is fine as long as the preview path never renders it (it uses `hasToken`). Confirm no code prints `env.token` in a status/preview message.

---

## 3. M4 — Make `FENCE_RE` stateless (global regex + `.test()`)

**Why:** `FENCE_RE = /^\s*```/g` has a `g` flag and is consumed with `.test()` in a loop. `.test()` on a `/g` regex advances `lastIndex`, making results dependent on prior calls — a real (if narrow) correctness hazard for fence detection.

**Current code** (`modules/atlassian/src/storage-xml.ts:14`, used at 55 and elsewhere).

**Change (pick one, prefer A):**
- **A.** Drop the `g` flag: `export const FENCE_RE = /^\s*```/;`. Since the regex is anchored with `^` and only used with `.test(line)` per line, the `g` flag adds no value and is the source of the hazard. Confirm no call site uses `matchAll`/`exec` on `FENCE_RE` (it doesn't — only `.test()`).
- **B.** If `g` is ever needed, construct a fresh RegExp per call or reset `lastIndex` before each `.test`.

**Files:** `modules/atlassian/src/storage-xml.ts`, `modules/atlassian/test/*` (fence-detection tests).

**Verification:** `pnpm -r typecheck`; `cd modules/atlassian && ./node_modules/.bin/vitest run`. Add a test that feeds two lines where the first is a fence and the second is a fence, asserting both detect independently (guards against `lastIndex` carry-over).

**Risk/effort:** trivial / tiny.

---

## 4. M5 — Type the `AgentDef` spread instead of double-casting

**Why:** `packages/core/src/handlers/models.ts:219` does `d.add as unknown as Record<string, unknown>[]`, erasing `AgentDef`. It's only safe because the consumer (`modules/setup/src/modelSync.ts:157`) reads only `i.id`. A future field access would break silently.

**Change:**
1. In `modules/setup/src/modelSync.ts`, type `SyncDocs.addAgents` (and the `docs.agents` it spreads into) as `AgentDef[]` (or at least `Pick<AgentDef,"id">[]`) instead of `RawItems`/`Record<string,unknown>[]`.
2. In `packages/core/src/handlers/models.ts:219`, remove the double cast and pass `AgentDef[]` directly.

**Files:** `modules/setup/src/modelSync.ts`, `packages/core/src/handlers/models.ts`, `modules/setup/test/modelSync.test.ts` (line 118 uses plain objects — widen those to conform to `AgentDef`/`Pick`), `packages/core/test/*`.

**Verification:** `pnpm -r typecheck`; `cd modules/setup && ./node_modules/.bin/vitest run`; `cd packages/core && ./node_modules/.bin/vitest run`.

**Risk/effort:** low / small. Widen the `SyncDocs` type carefully so other `RawItems` consumers aren't broken (check all references to `addAgents`/`docs.agents` first).

---

## 5. M6 — Harden session image persistence (atomicity + torn-file recovery)

**Why:** `storeImages` (`modules/session/src/history.ts:114`) writes images with `writeBinary`. The port doc claims atomic, but it wasn't confirmed in either host (VS Code `hosts/vscode/src/host.ts`, JetBrains `hosts/jetbrains/.../host/WorkspaceFiles.kt`). A truncated image would be "restored" by `load`/`SAFE_IMAGE` on a later read.

**Change:**
1. **Confirm** both host `writeBinary` implementations are atomic (write-to-temp + rename). If either isn't, make it atomic (temp file in same dir + rename).
2. **Add recovery:** in `history.ts` `storeImages`, after `writeBinary`, verify by re-reading the file's sha256 and comparing to the in-memory `hash`; on mismatch, re-write once. This defends against any non-atomic host without changing the port contract.
   - Keep it cheap: only re-hash when `exists` was false (fresh write), not on the already-present path.
3. Optional: in `load`, validate each image file's hash on restore and quarantine (like the JSON path) rather than trusting it.

**Files:** `modules/session/src/history.ts`, host `writeBinary` impls (`hosts/vscode/src/host.ts`, `hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/WorkspaceFiles.kt`), `modules/session/test/*` (history image tests).

**Verification:** `pnpm -r typecheck`; `cd modules/session && ./node_modules/.bin/vitest run`; `./gradlew test` (JetBrains). Add a test simulating a truncated image on disk and asserting re-write/quarantine.

**Risk/effort:** medium / small-to-medium. Most work is confirming the two host implementations.

---

## 6. M1-T — Regression test for the glob glue case (no code change)

The `**/*.md` behavior is *correct* (§8), but the shipped documenter `writePaths` pattern (`**/*.md`, `modules/roles-skills/src/defaults/roles.ts:176`) reaching `matchGlob` has no test pinning it. Add tests so a future "simplification" of `globToRegex` can't silently break it.

**Files:** `modules/roles-skills/test/roles.test.ts`.

**Add cases:**
```ts
assert.matchGlob("**/*.md", "a/b/foo.md") === true;
assert.matchGlob("**/*.md", "foo.md") === false;   // no dir separator -> not matched
assert.matchGlob("**/x.ts", "x.ts") === false;
assert.matchGlob("**/x.ts", "a/x.ts") === true;
assert.matchGlob("*.md", "a/b.md") === false;
```
**Verification:** `cd modules/roles-skills && ./node_modules/.bin/vitest run`.

**Risk/effort:** trivial / tiny. (Optional: add a one-line comment at `globToRegex` documenting that `**` must remain `split/join(".*")` so the following `[^/]*` keeps the segment boundary — this is the load-bearing subtlety.)

---

## 7. Cross-cutting themes (grouped low findings)

These themes account for most of the ~90 low findings. Each is a small, reviewable change; tackle in this order.

### 7A. Remove dead code (verified, no consumer)
| Symbol | File:line | Action |
|--------|-----------|--------|
| `running()` | `hosts/jetbrains/.../host/ProcessRegistry.kt:116` | Remove (test-only caller) or mark reserved |
| `imgBytesToB64` re-export + `bytesToB64` | `modules/session/src/history.ts:240`, `api.ts` | Remove both |
| `isExternalPreview` | `modules/permissions/src/preview.ts:10` + `api.ts:2` | Remove from public API (duplicated by `groupOf`/`safeGroup`) |
| `updatePage` | `modules/atlassian/src/confluence.ts:79` + `api.ts:29` | Remove (tools use the split pair) |
| `lines()` | `modules/tasks/src/changes.ts:38` | Remove (use `nulLines`) |
| `atlassianErrorMessage` | `modules/atlassian/src/types.ts:120` | Inline or remove |
| `requireJql` | `modules/atlassian/src/jira.ts:200` | Use in `jira_searchTool` or remove export |
| `settledPlan` import | `packages/webview/src/stateHandlers.ts:4` | Remove unused import |
| `looksLikeKey` re-export | `packages/webview/src/SettingsView.tsx:22` | Remove (importers use `fields.tsx`) |
| `ClientOpts.baseUrl.confluence` | `modules/atlassian/src/client.ts:12` | Remove or wire through |
| `passwordsOn` | `modules/engines/src/claudePolicy.ts:74` | Delete (byte-identical to `policyOn`) |
| `sep` field / `unknown` branch | `modules/business-policy/src/secretTypes.ts:19`, `secretKeys.ts:86` | Remove unreachable read |

**Verification:** `pnpm -r typecheck` (catches dangling refs); `pnpm -r test`.

### 7B. Unbounded / module-level state
| Symbol | File:line | Action |
|--------|-----------|--------|
| `policyGate.continued` Set | `modules/session/src/policyGate.ts:12` | Key on per-session state, drop in `dropSession` |
| `AtlassianCredentials.skipped` | `modules/atlassian/src/credentials.ts:33` | Clear on session end / project detach |
| `SelfWriteGuard.hashes` | `modules/config/src/store.ts:19` | Bound/evict or rely on `syncLayer` |
| `attached` Set | `packages/sidecar/src/server.ts:30` | Add release path |
| `nativeLoop.readGuards` WeakMap | `modules/engines/src/nativeLoop.ts:82` | Pass `ReadGuard` explicitly |

**Verification:** targeted unit tests + `pnpm -r test`.

### 7C. Listener leaks (sidecar / webview)
| Site | File:line | Action |
|------|-----------|--------|
| `link.onNotification` per process | `packages/sidecar/src/host.ts:58` | Return a disposer, call on proc exit |
| `notificationHandlers` not cleared on `close()` | `packages/sidecar/src/rpc.ts:87` | `this.notificationHandlers.length = 0` in `close()` |
| `process.on('exit')` no `off` | `packages/sidecar/src/debugSink.ts:74` | Add `dispose()` |
| VS Code `window` message listener | `packages/webview/src/bridge.ts:218` | Hold + return unbind, call on teardown |

**Verification:** `pnpm -r test`; `cd packages/sidecar && ./node_modules/.bin/vitest run`; `./gradlew test`.

### 7D. Swallowed errors that should at least log
Representative (apply the same "log or propagate" pattern to each): `ledger.load` torn-tail skip (`modules/ledger/src/ledger.ts:43`), `setup/bench` measure* catches (`modules/setup/src/bench.ts:78`), `setup/draftChannels` rollback (`modules/setup/src/draftChannels.ts:116`), `setup/recommend` researcher (`modules/setup/src/recommend.ts:112`), `core/modelsReprobe` `.catch` (`packages/core/src/handlers/modelsReprobe.ts:34`), `core/modelsCaps` `.catch` (`packages/core/src/handlers/modelsCaps.ts:37`), `session/stepSave` save `.catch` (`modules/session/src/stepSave.ts:18`), `sidecar/debugSink` flush catch (`packages/sidecar/src/debugSink.ts:108`), `sidecar/host` killTree catch (`packages/sidecar/src/host.ts:80`).

**Action:** route through the module's existing logger / `host.log` (never throw from a never-fail path) so a persistent failure is diagnosable.

**Verification:** `pnpm -r test`; add a couple of tests asserting the log call on failure.

### 7E. Duplicate predicates / helpers
- `policyOn` / `passwordsOn` (7A).
- `recordUsage` vs `onUsage` cost-cap block: `modules/session/src/usage.ts:18` vs `modules/session/src/taskEvents.ts:31` → extract `accumulateCost(run, cost, agent, ledger)`.
- JetBrains `base/rel` prefix-strip in 3 files → shared `ProjectPaths.relative(base, abs)` (Kotlin).
- `AtlassianCredentials` site-URL builder `https://${baseUrl.replace("https://","")}/...` in `modules/atlassian/src/jira.ts:87,111,426` → `siteUrl(baseUrl, path)`.
- `check-boundaries.mjs` / `check-functions.mjs` duplicated `walk()`/SKIP + divergent `.tsx` exclusion regex → shared `scripts/lib/walk.mjs`; fix the boundary exclusion regex to `\.(test|spec|d)\.(ts|tsx)$`.

**Verification:** `pnpm -r typecheck`; `pnpm -r test`; `node --test scripts/*.test.mjs`; `./gradlew test`.

### 7F. Doc / comment drift (cheap, high clarity value)
- `modules/atlassian/src/confluence.ts:27,87` — move v1-GET rationale onto `getPage`; reconcile the two contradicting `body.storage` comments.
- `modules/config/src/loader.ts:43` — rename `migrate` → `addDefaultVersion` (it only injects `version`).
- `modules/code-health/src/types.ts` — split report logic out into `report.ts` (misnamed file).
- `packages/webview/src/stateReplies.ts:135` — fix stale `onBypass` comment.
- `packages/webview/src/rolesSection.tsx:11` — dedupe `QUAL_MIN` / Qual types against `@stewart/models`.
- `modules/engines/src/stream.ts:139` — move orphaned JSDoc to `postForStream`.

---

## 8. Findings corrected on re-verification (NOT to "fix")

- **M1 / `globToRegex` (`modules/roles-skills/src/roles.ts`):** the audit claimed `**/*.md` compiles to `^[^.]*[^/]*.md$` matching `foo/md`. **This is wrong.** Live test shows `**/*.md` → `^.*\/[^/]*\.md$`, which correctly requires a directory separator. No behavior bug. Action is the regression test in §6 only.
- **M6 atomicity:** the `writeBinary` port contract (`modules/kernel/src/ports.ts:46`) is documented as atomic. The concern is only that this wasn't *confirmed* in both hosts. Action is confirmation + defensive re-hash (§5), not a rewrite.
- **Eval fixtures** (`packages/evals/fixture/base/src/cart.js` double-discount, `range.js` off-by-one): intentional eval faults/quirks, pinned by their own tests. No change.

---

## 9. Execution order & milestones

| Milestone | Contents | Gates to stay green |
|-----------|----------|---------------------|
| **M-A: Zero-risk quick wins** | M4 (drop `g`), all 7A dead-code removals, 7F doc drift, M1-T test | `pnpm -r typecheck`, `pnpm -r test`, `pnpm check:boundaries` |
| **M-B: Type-safety** | M2 (webview caps + boundary rule), M5 (AgentDef typing) | `pnpm -r typecheck`, webview + core + setup tests, `pnpm check:boundaries` |
| **M-C: Correctness/robustness** | M3 (single `.env` read), M6 (image hardening) | core + session tests, `./gradlew test` |
| **M-D: State & lifecycle** | 7B (unbounded state), 7C (listener leaks), 7D (swallowed-error logging) | `pnpm -r test`, `./gradlew test`, sidecar tests |
| **M-E: Dedup & scripts** | 7E (duplicates, shared walk helper) | `pnpm -r typecheck/test`, `node --test scripts/*.test.mjs` |

**Ordering rationale:** M-A first (reduces surface, zero behavior risk). M-B/M-C are independent and can run in parallel across packages. M-D/M-E are lower-impact cleanup, last.

**Per-change guardrails:**
- Update `docs/ai_docs/ARCHITECTURE_NOW.md` in the same commit as any module/run-path/protocol/config/host-wiring change (Hard Rule).
- Never push to origin (Hard Rule).
- Each milestone ends with the full gate set green: `pnpm -r typecheck && pnpm -r test && pnpm test:coverage && pnpm check:layers && pnpm check:boundaries && pnpm check:cycles && pnpm check:tsrefs && pnpm check:docs && pnpm check:functions && pnpm -r build && ./gradlew test koverVerify`.

## 10. Explicit non-goals
- No refactor of the eval harness's deliberate quirks (§8).
- No changes to the `forbidden` boundary *list* beyond optionally extending it to the webview (M2 step 3) — keep the ratchet baseline stable.
- No new public API surface; most changes are deletions or internal re-typing.
- No coverage-threshold changes.

---

# §11 — Adversarial interrogation (Claude Opus, 2026-12-09) — v2 source of truth

The plan was interrogated read-only by Claude Opus (Claude Code, `--permission-mode plan`, high effort). Every load-bearing claim below was re-verified live against the current source before being accepted. Where this section disagrees with §1–§9, **this section wins**.

## 11.1 Verdicts

| Item | Verdict | Note |
|------|---------|------|
| M1 / §6 (glob) | **REJECT as written → replace with a real fix (H1 below)** | The glob is a real bug, but in the *opposite* direction from the plan's "false positive" analysis |
| M2 (webview `modelCaps`) | **REJECT** | False premises; see 11.3-w3 |
| M3 (single `.env` read) | **APPROVE-WITH-CHANGES** | Token must *not* go into `EnvImport`; see 11.3-w2 |
| M4 (`FENCE_RE` `g` flag) | **REJECT — NO-OP** | The file never had a `g` flag |
| M5 (`AgentDef` cast) | **APPROVE-WITH-CHANGES** | Fix locally at `models.ts:219`; do **not** retype `SyncDocs.agents` |
| M6 (image persistence) | **APPROVE-WITH-CHANGES** | Diagnose fix: make hosts' `writeBinary` atomic + validate hash on load |
| 7A (dead code) | **APPROVE-WITH-CHANGES** | 3 corrections below |
| 7B (unbounded state) | **REJECT/DEFER** | Defer all five items |
| 7C (listener leaks) | **APPROVE-WITH-CHANGES** | Only `sidecar/host.ts:58` matters; ordering dependency on `ProcessRegistry.kt` |
| 7D (swallowed errors) | **APPROVE-WITH-CHANGES** | `bench`, `draftChannels`, `stepSave`, `ledger` sites have no logger — each needs one threaded in |
| 7E (dedup) | **APPROVE-WITH-CHANGES** | Citation corrections; add `pnpm test:scripts` to gates |
| 7F (doc drift) | **APPROVE-WITH-CHANGES** | Two infeasible/mis-scoped items removed |

## 11.2 New high-severity findings (missed by the audit) — H1, H2

### H1. `matchGlob` root-level false negatives (the real M1)
**Confirmed live.** `globToRegex` (`modules/roles-skills/src/roles.ts:11-18`) emits `.*` for `**`, so `**` followed by more pattern still requires a slash. Verified runs:
- `**/*.md` vs `README.md` → **false** (should match a root README)
- `**/test/**` vs `test/a.ts` → **false**
- `**/*.test.ts` vs `a.test.ts` → **false**
- `**/test_*` vs `test_x.py` → **false**

**Impact (verified):** these are the *shipped* `writePaths` for the tester role (`modules/roles-skills/src/defaults/roles.ts:85`) and `**/*.md` for the documenter (`roles.ts:176`). Through `denyWrite` (`modules/tools/src/policy.ts:123`), the tester role cannot write root-level test files like `a.test.ts` or files directly under `test/`, and the documenter cannot write a root `README.md`. The plan's §6 test would have **locked the bug in**.

**Fix:** make `**/` (star-star-slash) compile to `(?:.*/)?` so it also matches "no directories". Concretely, in `globToRegex`, after escaping, first replace `**/` with a placeholder, emit `(?:.*/)?` for it, and keep `**` → `.*` for the rest; keep `*`/`?` segment-boundary behavior. **Note: this widens role write permissions** (roles can now write files at the root that the patterns obviously intended to cover) — get explicit sign-off before landing. Add tests for all four live-verified cases plus the negative cases in §6.

**Files:** `modules/roles-skills/src/roles.ts`, `modules/roles-skills/test/roles.test.ts`. **Gates:** `pnpm -r typecheck`, `cd modules/roles-skills && ./node_modules/.bin/vitest run`.

### H2. `procRun.killTree` can kill the extension host's own process group
**Confirmed by read.** `hosts/vscode/src/procRun.ts:30-36`: `process.kill(-(child.pid ?? 0), "SIGKILL")`. If `child.pid` is unset (spawn failed before pid assignment), this becomes `process.kill(-0, "SIGKILL")` — `-0` targets **the current process's process group**, i.e. it can SIGKILL the VS Code extension host itself. Two secondary issues in the same file:
- The child is spawned without `detached: true` (procRun.ts:5-11), so it shares the parent's process group; "killTree" therefore kills the *parent's* group, not an isolated child tree — same root cause as the pid-0 hazard.
- `done` resolves on `child.on("exit")` (procRun.ts:16) instead of `'close'`; stdout/stderr pipes can still be draining, so `RunTerminal` (`modules/tools/src/process.ts:72-74`) can lose the tail of command output.

**Fix:** spawn with `detached: true` (POSIX), kill via `process.kill(-child.pid)` guarded by `if (!child.pid) return child.kill(...)`; fall back to `child.kill` on `ESRCH`; resolve `done` on `'close'` (with `'exit'` only as a timeout-free signal of termination for the error path). Apply the same review to the JetBrains host's `ProcessRegistry.kt` (`cancel`/`killTree`) for parity.

**Files:** `hosts/vscode/src/procRun.ts` (+ test), `hosts/jetbrains/.../host/ProcessRegistry.kt` (review). **Gates:** `cd hosts/vscode && ./node_modules/.bin/vitest run`; `./gradlew test`.

## 11.3 Corrections to the original plan items

**w1 — M4 is a NO-OP.** `FENCE_RE` at `modules/atlassian/src/storage-xml.ts:14` is `export const FENCE_RE = /^\s*```/;` — **no `g` flag** (confirmed by read; original audit claim was wrong). Nothing to change. *(The `g`-flag + `.test()` hazard is real for `INLINE_RE` at line 13, but it's only ever used via `matchAll`, which is safe.)*

**w2 — M3 token leak.** The original fix (add `token` to `EnvImport`) is unsafe: `handleAtlassianReadEnv` (`packages/core/src/handlers/integrations.ts:148-156`) returns `readAtlassianEnv(...)` **directly to the webview**, so a `token` field would ship the Atlassian token to the UI, violating the D15 "token never leaves core" rule (and failing `packages/core/test/integrations.test.ts`). **Corrected fix:** read `.env` once into a local `text` in `resolveToken` (line 90-92), then derive both the `hasToken` check and the token from that single parsed text (reuse `envImportFrom` for the check + one line-extract from the same `text`). `EnvImport` stays token-free.

**w3 — M2 rejected on false premises.**
- `packages/webview` is deliberately exempt in `scripts/boundaries.json` — the "forbidden pattern" framing doesn't apply; the webview legitimately receives a merged `ChannelSummary` (the `modelCaps` there is the server's merged summary, not the raw file).
- The probe's model list comes from `listModels()` (channel capabilities), not from caps keys — dropping the caps read changes what models appear.
- It breaks `packages/webview/test/app.test.tsx:1715-1718`, and the proposed boundary-rule extension (step 3) would fail CI on five webview files that read `modelCaps` on the summary by design (`SettingsView.tsx:49`, `agentExtra.tsx:108`, `rolesSection.tsx:19`, `wizardDeepThink.ts:38`, `stateReplies`/others).
- **Decision: no change.** If caps-shape drift is a concern, the right fix is a shared protocol type for `ChannelSummary.modelCaps` in `@stewart/protocol`, not removing the read.

**w4 — M5 scope reduction.** Do **not** retype `SyncDocs.agents`/`addAgents` — they carry raw YAML items shared with `modules/setup/src/cascade.ts` and `packages/core/src/handlers/configCascade.ts`. Fix locally at `packages/core/src/handlers/models.ts:219`: build a typed `AgentDef[]` from `d.add` at the point of use (validate/map each entry) so the downstream spread is typed, without touching the raw-YAML docs type.

**w5 — M6 misdiagnosed.** Both hosts' `writeBinary` are **non-atomic** (confirmed): `hosts/vscode/src/host.ts:109-111` (plain `workspace.fs.writeFile`) and `hosts/jetbrains/.../WorkspaceFiles.kt:178-183` (plain `writeBytes`) — while `writeAtomic` next to both *is* temp+rename. So the port doc's "atomically" claim (`modules/kernel/src/ports.ts:46`) is wrong. A post-write re-hash **cannot** recover from a crash (the process is dead), and the `exists()` guard at `modules/session/src/history.ts:113` means a half-written image is never rewritten. **Corrected fix:** (a) make both hosts' `writeBinary` temp+rename like their `writeAtomic`; (b) fix the port doc comment; (c) on `load`, validate each image's sha256 against its filename and quarantine bad ones (mirrors the JSON quarantine at `history.ts:137-139`).

**w6 — 7A dead-code corrections.**
- **Keep** `ProcessRegistry.running()` — five Kotlin test assertions use it; if it's reserved API, say so in a comment; otherwise convert the tests to a documented public-API test. Do not delete.
- **Skip** `ClientOpts.baseUrl.confluence` — explicitly reserved for scoped tokens (D20); removing it breaks the documented roadmap hook.
- The `passwordsOn` duplication also exists at `modules/engines/src/nativeModel.ts:90`, not only `claudePolicy.ts:74` — remove both.
- Removing `updatePage` requires updating `docs/ai_docs/ARCHITECTURE_NOW.md:53` in the same commit (Hard Rule).

**w7 — 7F infeasible/mis-scoped items removed.**
- QUAL_MIN dedup **impossible**: the webview may only depend on `@stewart/protocol`; `rolesSection.tsx:10` documents the deliberate mirror. Drop the item (optionally add a cross-package consistency test).
- `types.ts` → `report.ts` split in `modules/code-health` is a module-structure change (layer/boundary implications) — move it out of M-A "zero-risk" into a separate, explicitly-scoped task or drop.

**w8 — 7C ordering dependency.** The `link.onNotification` disposer fix at `packages/sidecar/src/host.ts:58` must **not** detach the notification handler before `ProcessRegistry.kt`'s output-reader thread has drained — otherwise trailing process output is lost. First make `ProcessRegistry` join the reader thread before emitting `proc.exit`, *then* add the disposer. Defer `debugSink`/`server.ts`/`bridge.ts` leak items (bounded in practice).

**w9 — 7D logging gaps.** `bench.ts`, `draftChannels.ts`, `stepSave.ts`, `ledger.ts` have no logger in scope; "add a log line" is underspecified. Each needs a debug sink / `host.log` dependency threaded in. Keep the item but scope it per-site with the dependency change named.

**w10 — 7E citation fixes.** The URL-construction duplication is at `modules/atlassian/src/tools.ts:426` (not `jira.ts:426`); the full set is `jira.ts:87,111,149` + `confluence.ts:17,107,126`. Add `pnpm test:scripts` to the gate list (the shared `walk.mjs` change touches script tests).

**w11 — Gates.** Per-milestone gate list is missing `pnpm test:scripts` (script changes), `./gradlew test -Pe2e` (host changes), `pnpm check:docs` and `pnpm test:coverage` (M-A touches `ARCHITECTURE_NOW.md`), and `./gradlew test` for Kotlin changes. Use the full set from §9 for every milestone that touches the respective surface.

## 11.4 Corrected milestones

| Milestone | Contents (v2) |
|-----------|---------------|
| **H-first (new, do before M-A)** | **H2** `procRun` process-group kill + `exit`→`close` (VS Code host tests; review `ProcessRegistry.kt`). High severity, independent. |
| **M-A'** | H1 glob fix (with permission-widening sign-off) + its tests; 7A corrected dead-code removals (minus `running()`, minus `baseUrl.confluence`, plus `nativeModel.ts:90` copy); 7F minus the two removed items (ARCHITECTURE_NOW updated for `updatePage`); **M4 deleted** |
| **M-B'** | M5 local typed mapping only; **M2 deleted** |
| **M-C'** | M3 corrected (single local read, `EnvImport` stays token-free) + `integrations.test.ts` guard; M5-corrected M6 (atomic `writeBinary` both hosts + port-doc fix + load-time hash quarantine) |
| **M-D'** | 7C only `sidecar/host.ts:58` *after* `ProcessRegistry` reader-join; 7D per-site with named logger dependency; **7B deferred** |
| **M-E'** | 7E with corrected citations + `pnpm test:scripts` in gates |

**Top-5 most damaging weaknesses (Opus):** (1) H1 — the glob bug is real and opposite to the plan's analysis; the planned test would lock it in; (2) M3 would leak the Atlassian token to the webview; (3) M2's premises are false and the change breaks tests + picker; (4) M6's post-write re-hash is useless after a crash and both hosts' `writeBinary` are non-atomic; (5) the "everything re-verified" claim was false and the two highest-severity live hazards (H1, H2) were missed — `kill(0)` can kill the extension host, and `exit`-not-`close` loses command output tails.

## 12. Build status (2026-12-09)

Built (commits 68655d6, 93454f6, 0d94e8b + 7E commit; all gates incl. `test:scripts`, gradle test/kover green; `-Pe2e` not run — needs display): H2 (+2 s `close` grace so a backgrounded grandchild can't hang `done`), H1, M3, M5, M6 (image-name hash has always been sha256 of raw bytes, verified in git history), 7A (skipped `sep`/`unknown` branch — reachable; kept `running()`, `baseUrl.confluence`), 7C (`sidecar/host.ts` disposer after ProcessRegistry reader-join, `rpc.close()` clears handlers), 7E (Atlassian `siteUrl`, session `accumulateCost`, shared `scripts/lib/walk.mjs`), 7F (`migrate`→`addDefaultVersion`, stale comments, JSDoc, confluence comment reconcile). Rejected/no-op: M2, M4, M1-T. Deferred: 7B. **Updated 2026-12-09:** 7D built (§14); 7E Kotlin `ProjectPaths.relative` built (§15). Open observation resolved in §13.

## 13. Glob consolidation (2026-12-09)
`globToRegex`/`globError`/`matchGlob` now live in `@stewart/kernel` (`glob.ts`); `FindFiles`, `tools/policy.ts` and `validateRoles` use them and the roles-skills copy is gone. Advisor-driven hardening: brace alternatives translated as globs, `[!..]` negation, classes exclude `/`, uncompilable `writePaths` reported by `validateRoles`. `roles-skills` keeps its kernel dependency (for `globError`), so its dependency-count baseline stays 3; `tools` no longer imports `roles-skills` in `src/` (only `test/roleRegistry.test.ts`), so that dependency moved to `devDependencies` in §15. `validateRoles` errors are advisory (shown in config status; only `*.yaml:` parse errors are fatal); no code builds `writePaths` from real paths.

## 14. 7D per-site logging (2026-12-09)
Built. Each swallowed-error site now has a named logger dependency threaded in, with a test per site:
- `ledger.ts` `RunLedger.load`: optional `onWarn` for torn lines (session wires `host.log`).
- `bench.ts` `benchModel`: the `env` param (`{clock, probe, onFail}`) carries optional `onFail(step, e)` called once per failed step (core wires `host.log`).
- `draftChannels.ts` `rollbackDraftChannels`: rollback write/delete failures logged via `SetupSessionDeps.log` (core wires `host.log`); no longer swallows.
- `recommend.ts` `researcherReply`: researcher chat failures logged via new `RecommendOptions.log` (core wires `host.log`).
- `stepSave.ts` `stepSaver`: optional `onFail(e)`; synchronous save throws and async rejections both reach it (and `running` can no longer stick); a throwing `onFail` (e.g. `host.log` on a closed link) is itself caught, so the logger cannot break the saver — wired from `sessionTurn.ts` and `child.ts` via `host.log`.
- `modelsReprobe.ts` / `modelsCaps.ts` `.catch` sites log via `ctx.host.log` (probe + window-probe failures).
- `debugSink.ts`: added `dispose()` (removes the `exit` hook + flushes); the flush catch documents the by-design drop (the sidecar sink is the process's only file writer, so it can't log to itself).
Gates: per-package typecheck + test green; `pnpm -r test` green. 7E Kotlin `ProjectPaths.relative` built in §15.

## 15. Tools fence + dependency follow-up (2026-12-09)
- Write-fence normalisation fix: `decide` matched the raw path against `writePaths`, so `docs/../src/app.ts` passed a `docs/**` fence and `GenerateImage` (preview kind `other` — path-less, so `policyApprove` could not re-check it) overwrote `src/app.ts`; `denyWrite` now normalises (`posix.normalize`, backslashes) before the outside-project / denied-dir / `writePaths` checks — verified by policy + registry tests.
- Tools dependency cleanup: `@stewart/roles-skills` moved to `devDependencies` (test-only), deps baseline `tools` 6 → 5, README Owns/Depends lines rewritten to match reality.
- 824a98a regressions fixed: `check:functions` 3 offenders (`benchModel` env param, `modelsCaps` `CapsEnv`), the deleted `excludeChannels` doc comment restored, `stepSave` hardened against a throwing logger.
- Built since: absolute in-workspace write paths now resolve through `Tool.writeTarget` before `decide` (raw-path fallback keeps the fail-closed reasons); correction — the GenerateImage approval card always showed the path (the card renders the tool args), the actual gap was the path-less preview, now `other` previews may carry `path` so `policyApprove` re-checks and the grant audit records it; 7E Kotlin `ProjectPaths.relative` built. Remaining: `-Pe2e` not run. 7B built in §16.

## 16. 7B built (2026-12-09)
- `policyGate.continued` module-level Set removed: `Continue` answers now live in a `policyAnswers` Set owned by `SessionService` (lead and child runs share the one instance); a session delete (`/clear`, `history.delete`, retention expiry) drops that session's keys and fires the new `onSessionDeleted` hook.
- `AtlassianCredentials.skipped`: new `clearSkipped(sessionId)`, wired to `onSessionDeleted` in `core.attachProject`.
- `SelfWriteGuard.hashes`: LRU-capped at 256 tracked files (re-recording refreshes recency).
- `nativeLoop.readGuards` WeakMap removed: the `ReadGuard` is threaded explicitly through `executeBatch`'s `BatchCtx` (it was a WeakMap keyed by the turn — collected with the run, not a leak; now explicit).
- `attached` Set (sidecar): won't-fix — one sidecar process per project in JetBrains, killed on project close; VS Code attaches one project in-process, so the Set is bounded.
