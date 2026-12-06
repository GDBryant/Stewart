# Repository Code Health Report (v2)

Date: 2026-12-05 · Supersedes `2026-12-05-code-health.md` (v1, earlier today). Same-day delta: v1 was produced before `fix(health,engines): ... split nativeLoop.run` (HEAD `35e6423`) landed; v2 audits the current tree.

## Scope and method

Whole-repository audit via parallel auditors (project-health workflow), 363 in-scope files / 30,714 LOC / 46 batches, plus the project's own gates run fresh on 2026-12-05 (after v1). Three batches (packages/core handler types/util/index/probeLoop + 3 evals fixtures; packages/evals qualify/results/runner/swebench*) repeatedly failed worker citation validation and were audited directly by the main agent instead. 363/363 files covered; no scope left unchecked. Scores are heuristic auditor judgement (bands: Green ≥9.5, Yellow 7.0–9.4, Red <7.0).

## Gate results (fresh run 2026-12-05, post-HEAD 35e6423)

| Gate | Result | v1 → v2 |
|---|---|---|
| `check:layers` | ok — 19 modules, single-entry exports, no violations | = |
| `check:boundaries` | 0 violations; 2 size warnings: `modules/setup/src/probe.ts` (309), `packages/webview/src/state.ts` (306) | = |
| `check:cycles` | no violations (297 modules, 710 deps) | = |
| `check:tsrefs` | in sync | = |
| `check:docs` | ok (v3.1.7, 19 modules) | = |
| `check:functions` | **pass — 0 offenders** | **fixed** (v1: `nativeLoop.ts::run` complexity 12/depth 4/52 lines) |
| `pnpm -r typecheck` | pass, all packages | new (not run in v1) |
| `pnpm test:coverage` | **pass — ~2,362 tests, 0 failures, 0 skipped**; all 25 packages ≥90% line / ≥80% branch (weakest: vscode-host 95.8/93.5 lines, setup 96.8/88.9 branches) | **new** (v1: not re-run, stale dirs) |
| JetBrains `./gradlew test koverVerify` | **pass — BUILD SUCCESSFUL, koverVerify green** (run from repo root; `hosts/jetbrains` has no build file) | **new** (v1: not run) |
| `pnpm test:scripts` | pass — 48 node:test, 0 skipped | new |
| Skipped-test scan | no real skips in TS or Kotlin (only fixture strings in `modules/code-health/test/metrics.test.ts`) | new |

**Every project gate passes on this tree.** No gate failure to cap the band.

## Overall score

**9.6/10 (Green)** (v1: 9.7) — full coverage, all gates green; the drop is from newly verified findings (non-atomic writes, a likely fixture off-by-one, a weak CSP nonce) rather than from anything v1 missed. Lexical measurements (347 files / 29,608 LOC, merged): no file >500 LOC; 1 function >60 and 1 >120 lines (both in `hosts/vscode/webview/webview.js`, the checked-in minified bundle — opaque artifact, excluded from findings); 47 functions with branches >10, 21 with >15; nesting ≥4 in 7 functions; 5 suppression markers (1 is a false positive: `@ts-ignore` text inside a skill-body template literal in `modules/roles-skills/src/defaults/pipelineSkills.ts`).

## v1 → v2 regression scan

### Fixed
- **`check:functions` gate** — v1's only gate failure (`nativeLoop.ts::run` complexity 12, depth 4, 52 lines) is gone: `run` was split (HEAD `35e6423`) into `run` (~40 lines) + `runBatches` + `collectWarnings` + `noCallsOutcome` + `postBatchStop` (`modules/engines/src/nativeLoop.ts:39,96,116,23,33` — verified by read). Gate re-run: 0 offenders.
- **`pnpm test:coverage`** — now green and fresh (was unrun/stale in v1).
- **JetBrains `test koverVerify`** — now run and green (was unrun in v1).

### Still open (re-verified this pass)
- **`modules/engines/src/readGuard.ts:4` trim-marker mismatch** — `stillInContext` checks for `"[Stewart: tool result truncated"` but `outputCap.ts` emits `"[truncated"` (ReadFile, `outputCap.ts:27`) and `"[output truncated:"` (other tools, `outputCap.ts:36`). No shared marker exists in the repo (verified by read of both files). A trimmed re-read still serves the full-content stub path logic correctly *only* because re-reads of changed files bypass `stillInContext` — for an unchanged file whose first read was trimmed, `stillInContext` returns false and the file is re-read in full on every repeat, silently defeating the dedup. User-visible impact is wasted tokens, not wrong content. Severity: med (v1 said likely user-visible bug; impact is lower than v1 framed).
- **Checked-in minified bundle** `hosts/vscode/webview/webview.js` (~276 KB, single line) — unauditable as source; regenerate from `packages/webview` and stop checking it in.
- **God classes / low cohesion** (med): `ManagedChannel` `modules/channels/src/registry.ts:15` (28 methods: semaphores, circuit breaker, policy screening, secret custody, streaming, pricing, caps); `ChildRunner` `modules/session/src/child.ts:32` (286 LOC, ~27 methods across delegation, channel admission, permission gating, turn execution, health tracking); `Composer.tsx` (277 LOC: slash menu, key handling, image attachment, outbox, busy-run actions).
- **Weak CSP nonce** `hosts/vscode/src/extension.ts:76` — `String(Date.now())`, predictable (verified). Use `crypto.randomUUID()`/`getRandomValues`.

### Regressed / new this pass
- **Non-atomic config writes** (new theme, med): `scripts/sync-version.mjs:42` bumps 4 files sequentially with no rollback — a mid-loop failure leaves the repo half-versioned; `packages/webview/src/channelExtra.tsx:53` rewrites channels.yaml whole-file without temp+rename; `packages/core/src/handlers/qualify.ts:56` read-modify-writes channels.yaml without a per-project lock (two concurrent `persistQualified` calls can lose an update). Note `modules/config` has atomic-write infrastructure; these paths bypass it.
- **Likely fixture off-by-one** `packages/evals/fixture/base/src/range.js:3` — `for (let i = start; i < end - 1; i++)` never yields `end-1`, inconsistent with `[start, end)` naming (verified by read; whether any eval task depends on the missing value is unverified).
- **Concurrent config.set lost update** `packages/core/src/handlers/config.ts:50` — `cascadeConfigSet` merges against the documented pre-write `ctx.userLayer` snapshot (`configCascade.ts:11`), so two concurrent sets can lose a change (unverified behavior, verified code shape).

## Headline findings (v2, verified by read unless noted)

1. **MED** `modules/engines/src/readGuard.ts:4` — see regression scan (still open, reframed). Fix: one exported marker constant shared with `outputCap.ts` + regression test.
2. **MED** Non-atomic writes: `scripts/sync-version.mjs:42`, `channelExtra.tsx:53`, `qualify.ts:56` (new).
3. **MED** `packages/evals/fixture/base/src/range.js:3` off-by-one (likely intentional? unverified; add a test either way).
4. **MED** `hosts/vscode/src/extension.ts:76` CSP nonce from `Date.now()`.
5. **MED** Cohesion: `registry.ts` / `child.ts` / `Composer.tsx` god objects (recurring).

## Per-area findings

### Complexity hotspots (branches >10, measured)
`hosts/jetbrains/.../host/ProcessRegistry.kt:42` (11); `StewartProjectService.kt:77` (11); `modules/channels/src/claude/claudeProbe.ts:30,38` (12 each); `modules/engines/src/loopGuard.ts:52` (13 — recurring since v1/2026-12-02); `scripts/check-functions.mjs:35,115` (12/15); `scripts/check-layers.mjs:10` (14); `scripts/analyze-debug-log.mjs:30` (11). (v1's `nativeLoop.ts:19` entry is removed.)

### Behavior / correctness risks (verified by read, behavior unexercised)
- **evals harness** (new area this pass): `kit.ts:28` `sh()` executes caller strings via `/bin/sh -c` (injection if a caller interpolates untrusted input); `kit.ts:135` `nodeEval` shell-interpolates the eval script (breaks on quotes/`$()`); `nodeHost.ts:80` `proc.run` children outlive the host unless cancelled; `nodeHost.ts:28` `applyEdits` replaces only the first anchor (silent wrong-location edit on duplicates); `nodeHost.ts:19` `atomicWrite` leaves `.tmp-*` behind on rename failure; `configStore.ts:18` unreadable config files silently skipped (med); `runner.ts:48` public mutable `dispatch` reassigned post-construction (recurring); `swebench/instances.ts:38` unguarded `JSON.parse` per line — one bad record aborts the whole dataset load (recurring); `swebench/grade.ts:12` `SUITE_RAN` bracket/regex heuristic is broad (recurring); `swebench/logParsers.ts:92` `prev` closure state is order-dependent (recurring); `swebench/docker.ts:53,63` `rmi`/`rm` errors ignored (recurring).
- `packages/core`: `qualify.ts:61` mutates live channel config during persist (concurrent readers can see partial merge, med); `qualify.ts:79` `persistAllQualified` clears the record stash even when a persist threw (setup.approve loses them, med); `config.ts:29` serial, unguarded per-channel secret fetch in `config.get`; `config.ts:50` pre-write snapshot cascade (see regression); `core.ts:136` `primeWindows` fire-and-forget swallows errors; `channelProbe.ts:24,68,82` three probe-failure catch blocks all silent.
- `modules/session`: `session.ts:79` `enqueue` uses `prev.then(fn, fn)` — a rejected prior turn re-runs `fn` as a rejection handler (verified by read; unverified whether that is a bug or an intentional retry); `taskEvents.ts:31` + `usage.ts:18` duplicated cost-accrue/cap-abort logic (recurring); `usage.ts:18` `recordUsage` at 0% function coverage per checked-in coverage data (re-run today shows package passes — verify branch separately); `child.ts:183` unknown channel in `admitChannel` becomes a silent no-op release (med); `child.ts:204` double `task.failed` emission on one failed delegate; `child.ts:279` transcript persist failure logged and dropped; `policyScreen.ts:21` reference equality in `sameMessages` (no-op redactions can still emit notices); `planOps.ts:20` `changeTracker` created in `runnerFor` never disposed; `history.ts:114` `storeImages` passes the b64 **string** to `writeBinary` (confirm host contract).
- `modules/setup`: `session.ts:107` `Object.assign` mutates `draft` before `persist()` — reject leaves memory/disk diverged (med); `settingsEscalation.ts:20` unguarded `parseYaml(baseSettings)` throws on malformed YAML (med); `cascade.ts:24` rename detection by positional index (misreads a same-position remove+add); `assign.ts:10` `explorer` aliases `lead`'s mutable profile object (recurring); `modelSync.ts:74` `uniqueAgentId` has no attempt cap; `session.ts:48` unchecked `as SetupDraft` cast (recurring).
- `modules/channels`: `stream.ts:167` HTTP-date `retry-after` → `Number()` NaN → no backoff on a 429 (new); `stream.ts:7` stalled-read `Promise.race` abandons `reader.read()` (later error can surface as unhandled rejection); `registry.ts:212` empty catch in `resolveEffortSupport` (deliberate, undocumented); `registry.ts:198` method `reasoningRouting` shadows the imported function (recurring); `service.ts:10` `adapterDeps: unknown` loses type safety (recurring); `claude/adapter.ts:80` stdout reader errors swallowed after auth probe.
- `modules/kernel`: `events.ts:31` `deliver()` calls `this.sink(ev)` with no try/catch — a throwing sink skips subscribers and can leave `flush()` pending un-cleared (med, unverified).
- `modules/engines`: `claudeComplete.ts:104` respawn-on-start-failure without re-checking `signal.aborted` (med, unverified); `exploreGuard.ts:65` `sweep()` turn math assumes exactly one `endTurn` per turn (med, unverified); `claudeComplete.ts:29` brace-slice mis-slices when braces absent (low).
- `packages/webview`: `SettingsView.tsx:51` `useAgentChannelTests` omits `store` from effect deps (stale-closure risk, recurring); `items.tsx:124` `set("apiKey","")` on every save, decoupled from Field defs (recurring); `MessageItem.tsx:50` `<img src>` without the `safeUrl` sanitization that markdown uses (low); `outbox.ts:104` retry can duplicate a landed send (at-least-once, no idempotency key); `fields.tsx:105` `looksLikeKey` over-broad (any ≥32-char string); `composerController.ts:48` session id from `Math.random`; `slashMenuModel.ts:3` `OPEN_RE` `*` should be `+` (recurring); `state.ts` initial literal omits ~15 later-patched fields (schema not in one place).
- **Kotlin host** (static read; `gradlew test koverVerify` passed today, so behavior is gate-covered but not per-finding verified): `WebviewRouter.kt:88` blocking `CompletableFuture.get()` in `routeSync` (med — confirm it is off-EDT); `HostRequestHandler.kt:97` env value `.jsonPrimitive.content` NPE on non-primitive (med); `HostRequestHandler.kt:130` `runReadAction` inside `invokeAndWait` throws when already on EDT (med); `ProcessRegistry.kt:59` output-reader thread never interrupted on cancel (med); `Link.kt:82` no double-start guard; `NodeFetcher.kt:124` raw `IOException` escapes `NodeFetchException`; `SidecarSupervisor.kt:205` catches `Throwable` in `retire()` (recurring); `WorkspaceFiles.kt:126` 3s busy-wait `awaitDiskWrite` (recurring); `StewartPanel.kt:79` + `WebviewResources.kt:26` JSON/JS interpolation into `executeJavaScript` (trusted provenance, low); `Env.kt:11` catches `Throwable` (recurring).
- **vscode host**: `extension.ts:125` no `deactivate`/detach path (leak hypothesis); `host.ts:20` `workspaceFolders![0]` non-null assertion; `host.ts:211` lazy `OutputChannel` never disposed; `procRun.ts:32` `process.kill(-(pid ?? 0))` could target process group 0 if pid missing; `routes.ts:109` fallback dispatches arbitrary `m.type` to core.

### Low-severity recurring themes (abridged; full table in `.stewart/reports/health-run-1.md`)
- **Swallowed errors**: `setup/sessionFiles.ts:19`, `setup/draftChannels.ts:116`, `session/history.ts:164`, `session/persist.ts:41`, `session/stepSave.ts:18`, `session/compact.ts:252,284`, `core/handlers/setup.ts:218`, `sidecar/host.ts:79`, `channels/registry.ts:212`, `code-health/metrics.ts:29` — log or surface instead of silent continue.
- **Type assertions bypassing safety**: `interaction.ts:72`, `models/caps.ts:66`, `models/profile.ts:68`, `tools/types.ts:129` (regex-rewritten error labels), `evals/qualify.ts:104`, `core/handlers/config.ts` (multiple).
- **Input mutation**: `business-policy/project.ts` (batch framing in a forEach), `tools/types.ts:73,229` (`coerceArgs`/`dropUnknownArgs` mutate caller args), `webview/segments.ts:16` (`appendDelta` mutates the item), `session/policyScreen.ts` splice path.
- **Duplication**: `rolesSection.tsx:83,88` `toggleSkill`/`needsWrite` duplicated across RoleCard/NewRoleCard; `rolesSection.tsx:111` mirrors core `resolveActiveLead`; `session/taskEvents.ts:31`/`usage.ts:18` cost logic; `Kotlin` path-relativization in `AddSelectionToChatAction.kt` + `HostRequestHandler.kt`.
- **Scripts**: `check-boundaries.mjs:23` + `rewrite-imports.mjs:11` match only double-quoted imports — single-quoted relative imports escape detection (med, recurring); `check-docs.mjs:34` version read from one host only; `new-module.mjs:21` hardcoded devDep versions; `sync-version.mjs:42` non-atomic (promoted above); `analyze-debug-log.mjs:118` fragile `argv.indexOf` parsing, `:18` lossy escape unescape; `bundle-node.mjs:62` sync fs in async; `run-vitest.mjs:43` silent Node fallback; `complexity-scan.mjs:50` missing accessor/constructor name handling vs check-functions.
- **Misc**: `sidecar/debugSink.ts:74` `process.on("exit")` never removed; `sidecar/server.ts:30` `attached` Set never cleared (recurring); `slash/commands/init.ts:85` `void …ask().then(…)` unhandled rejection; `roles-skills/skills.ts:56` module-level cache never invalidated; `business-policy/secretKeys.ts:21` placeholder set matches literal credential words; `business-policy/secretScan.ts:89` unterminated private-key block redacts to EOF; `catalog.ts:22` `new RegExp` from bundled data (trusted today).

## Healthy areas (10/10 or near, no findings)
kernel, ledger, models (caps/profile nits only), permissions, context (incl. `mentions.ts` — the "redaction marker" auditor flag was a read-tool artifact, not source), slash, config (roleMigrate/schema/store/userDir), tools (most files), session (compact*, delegateArgs, taskRun/taskTypes, runEvents, sessionTools, stepSave, plan, planDrive nits), setup (rank, recommend*, conformance*, smoke*, probe), engines (claudeCode, mcp, nativeModel, fakeCall, nativeBudget, nativeLoop after split), protocol, sidecar (rpc/main/server), webview (markdown, stateHandlers, stateReplies, stateTypes, wizardApply/Derived/Shared, all wizard step views), evals (kit nits above; tasks, fixtures, results, swebench report/run clean), roles-skills (defaults, chain, roleWindow, skills), scripts (most).

## Recommended next steps (re-ranked)
1. Fix `readGuard.ts` trim-marker mismatch — shared constant with `outputCap.ts` + regression test (open since 2026-12-01).
2. Add a `deactivate`/`crypto.randomUUID` nonce + `procRun.ts` pid guard in the vscode host (small, all in one file).
3. Make `sync-version.mjs` + `channelExtra.tsx` + `persistQualified` write atomically / per-project-serialized (reuse the config module's atomic write).
4. Extract `ManagedChannel` / `ChildRunner` / `Composer.tsx` collaborators when touching those files.
5. Audit `evals/kit.ts` `sh()`/`nodeEval` callers for tainted input; add temp-file cleanup to `nodeHost.atomicWrite`.
6. Make `check-boundaries.mjs` / `rewrite-imports.mjs` import regexes quote-agnostic.
7. Decide the `range.js` fixture semantics (test whichever is intended); stop checking in `hosts/vscode/webview/webview.js`.

## Unrun gates
None for the TypeScript/sidecar surface. JetBrains JCEF e2e (`./gradlew test -Pe2e`) requires a display/xvfb and was not part of this pass.
