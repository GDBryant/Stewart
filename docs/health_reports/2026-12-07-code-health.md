# Repository Code Health Report

Date: 2026-12-07 · Stewart v3.2.1 · HEAD `8d18a35`. Supersedes `2026-12-05-code-health-v2.md`. Full raw report: `.stewart/reports/health-run-3.md` (per-file scores for all 382 files).

## Scope and method

Whole-repository audit via parallel auditors (project-health workflow), 382 in-scope files / 34,050 LOC / 48 batches, plus the project's own gates run fresh on 2026-12-07. Scores are heuristic auditor judgement (bands: Green ≥9.5, Yellow 7.0–9.4, Red <7.0). One batch (atlassian storage/tools/types + business-policy api/check/project) initially failed the citation validator because files under `docs/health_reports/` were deleted mid-run; it was retried clean and merged. 382/382 files covered; no scope left unchecked. Note: the same mid-run deletion of 13 report files was staged in git and was restored with `git restore` — its cause is unknown, so worth a look at whatever tooling was active at the time.

## Gate results (fresh run 2026-12-07)

| Gate | Result | v2 → this |
|---|---|---|
| `check:layers` | ok — 20 modules, single-entry exports, no violations | +1 module (atlassian) |
| `check:boundaries` | 0 new violations (1 baseline); size warnings: `modules/setup/src/probe.ts` (309), `packages/webview/src/state.ts` (328), `packages/protocol/src/index.ts` (304) | probe/state recurring; protocol new |
| `check:cycles` | no violations (315 modules, 758 deps) | = |
| `check:tsrefs` | in sync | = |
| `check:docs` | ok (v3.2.1, 20 modules) | = |
| `check:functions` | **fail — `modules/atlassian/src/confluence.ts::getPage` complexity 11 > 10** (re-run and reproduced today) | **regressed** (v2: 0 offenders) |
| `pnpm -r typecheck` / `build` | pass — 26 of 27 workspace projects clean (which one was skipped is not recorded in the merged report) | = |
| `pnpm test:coverage` | **pass** — all packages ≥90% line / ≥80% branch | = |
| JetBrains `./gradlew test koverVerify` | **pass** — BUILD SUCCESSFUL (52 s), `:test` + `:koverVerify` green | = |
| JetBrains JCEF e2e (`-Pe2e`) | not run (needs display/xvfb) | = |
| `pnpm test:scripts` | not run this pass | not run in v2 either |

## Overall score

**9.7/10 merged — final band capped at Yellow (≤9.4)**: one gate failed and one verified high-severity defect (below). Lexical measurements: 3,325 functions; branches >10: 47, >15: 21; fn lines >60: 1, >120: 1 (both in `hosts/vscode/webview/webview.js`, the checked-in minified bundle — opaque artifact, excluded from findings); nesting ≥4: 7; files >500 lines: 1 (same bundle); 5 suppression markers.

## Headline findings

1. **HIGH, verified — shell-grant scanner bypass, `modules/permissions/src/shell.ts:108`**. `splitShellPrograms` splits quoted env-assignment values on whitespace: `FOO="a ls" rm -rf x` yields programs `["ls"]` (reproduced against the built `dist/shell.js`: also `FOO="a b" ls` → `["b"]`). At `modules/permissions/src/grants.ts:46` an `auto` grant approves a command when **every** parsed program is already granted, so with `ls` granted for the chat the `rm` executes without a prompt. The test at `modules/permissions/test/shell.test.ts:31` asserts the wrong output as characterization, locking it in. Fix: make the scanner quote-aware for assignment values, fix the test.
2. **HIGH, verified — read-only role bypass, `modules/tools/src/policy.ts:96`** (newly verified this pass; extends #1). `roleCommandAllowed` runs the same `splitShellPrograms` over `READONLY_PROGRAMS`, so a read-only role (auditor, tester, …) can execute `FOO="a rm" rm -rf x` — `rm` never appears in the parsed program list. Same scanner, second sink; one fix covers both.
3. **GATE FAILURE** `modules/atlassian/src/confluence.ts::getPage` complexity 11 > 10 — new since v2 (atlassian module landed); split the function.
4. **MED, verified — `modules/setup/src/smoke.ts:22`** — `bounded()`'s `setTimeout` is only cleared by `cleanup()`; a consumer that doesn't call it keeps the event loop alive for `timeoutMs` and can double-settle. (Auditor rated high; I verified the mechanism but the caller audit is not done, so med.)
5. **MED, verified — checked-in minified bundle** `hosts/vscode/webview/webview.js` (~280 KB, 591 lexical functions) — unauditable; build from `packages/webview` and stop checking it in (recurring).

## Regression scan vs v2 (2026-12-05)

### Fixed
- Nothing verifiably closed by a commit since v2: every recurring v2 finding I re-checked is still in the tree.

### Still open (re-verified this pass)
- **`modules/engines/src/readGuard.ts:4` trim-marker mismatch** (open since 2026-12-01): `stillInContext` checks for `"[Stewart: tool result truncated"` but `outputCap.ts` emits `"[truncated"` (`outputCap.ts:27`, ReadFile) and `"[output truncated:"` (`outputCap.ts:36`, other tools). A repeat read of an unchanged file whose first read was trimmed is re-read in full every time — wasted tokens, not wrong content. Fix: one exported marker constant shared by both files + regression test.
- **Non-atomic config writes**: `scripts/sync-version.mjs:42` (sequential writes, no rollback — verified), `packages/webview/src/channelExtra.tsx:53` (whole-file rewrite of channels.yaml — verified), `packages/core/src/handlers/qualify.ts:54` read-modify-writes channels.yaml with no per-project lock — `persistQualified` does re-read immediately before write (`qualify.ts:55`), so concurrent loss requires two overlapping persists; unverified.
- **`packages/evals/fixture/base/src/range.js:3`** off-by-one (`i < end - 1` never yields `end-1`, inconsistent with `[start, end)` naming — verified by read; whether any eval depends on the missing value is unverified).
- **Weak CSP nonce** `hosts/vscode/src/extension.ts:76` — `Date.now()` (recurring); also `extension.ts:41` temp file named `Date.now()` with no cleanup on failure.
- **Cohesion**: `ManagedChannel` (`modules/channels/src/registry.ts`), `ChildRunner` (`modules/session/src/child.ts`), `Composer.tsx` — recurring.
- **vscode host**: `host.ts:20` `workspaceFolders![0]` non-null assertion (verified — `wsRoot()` guards, `fileUri` doesn't); `routes.ts:114` fallback dispatches any unknown webview `m.type` to core (unverified); `routes.ts:89` skill path built from user-supplied `m.id` (unverified traversal).

### New / regressed since v2
- Shell scanner bypass (headlines 1–2) — v2's `tools/policy.ts` "fragile hand-rolled shell-allowlist" note was rated low; this pass the concrete bypass is reproduced, and it extends to the grant layer.
- `check:functions` failure in the new atlassian module.
- `packages/core/src/handlers/setup.ts:17` module-level `sessions` Map never pruned (med, verified).
- `packages/webview/src/bridge.ts:218` VS Code `window` `message` listener never removed, no disposer returned (med, verified).
- `packages/webview/src/state.ts:22` flat catalogue of ~30 near-identical bridge methods — growth hotspot (med, verified).
- `modules/atlassian/src/client.ts:49` three near-identical error-envelope pickers (med, verified); `storage.ts:47` `ac:link` fallback strips tags without entity decoding (med, verified); `adf.ts:17` link href read from text-node attrs (med, unverified).
- `modules/tasks/src/changesManifest.ts:51` checkpoint numbering from a listing capped at 20,000 entries — silent undercount/collision past the cap (med, verified).
- `modules/setup/src/draftChannels.ts:52` secret staged before file write — orphaned secret if the write throws (med, unverified).
- `modules/setup/src/smoke.ts:138` synchronous throw from `spec.start` settles `onSettle` pre-resolved (med, verified).

## Per-area findings

### Complexity hotspots (branches >10, measured)
`hosts/jetbrains/.../host/ProcessRegistry.kt:42` (11); `StewartProjectService.kt:76` (11, 47 lines); `modules/engines/src/loopGuard.ts` (13 — recurring); `scripts/check-functions.mjs` (12/15); `scripts/check-layers.mjs` (14); `scripts/analyze-debug-log.mjs` (11); `modules/channels/src/claude/claudeProbe.ts` (12 each, recurring). (v2's `nativeLoop.ts:19` entry remains fixed.)

### Behavior / correctness risks
- **Kotlin host** (gate-covered by today's `gradlew test koverVerify`; per-finding verified by read): `ProcessRegistry.kt:103` `killAll()` retry loop without sleep (low, latent); `:116` `running()` dead (low, verified); `NodeFetcher.kt:186` whole archive (≤150 MB) buffered before hash/extract (low, verified); `:278` top-level `nodeStewartError()` has no non-test caller (low, verified); `:180` redirect target not re-checked for scheme (low, unverified); `Link.kt:100` non-local return inside `synchronized` (low, subtle); `WorkspaceFiles.kt:126` 3 s busy-wait re-reading the file on every `edit()` (low, recurring); `:149` `walk()` no recursion depth cap (low, unverified); `UserConfigDir.kt:47` catch-all swallows migration failure (low, verified); `Env.kt:15` `defaultProbe` fallback path only, reflection result never asserted (low, verified); `HostRequestHandler.kt:53` duplicated try/catch across thread branches (low, verified); `WebviewRouter.kt:179` blocking `.get()` with no visible per-request timeout stalls the ordered worker lane (low, unverified); `StewartPanel.kt:112` re-runs `executeJavaScript` on unchanged theme CSS (low, unverified); `diffContent.ts:12` LRU eviction of a possibly-open diff URI (low, verified); `host.ts:156` diff preview left-side URI scheme assumption (low, unverified); `host.ts:120` `fs.rm(tmp)` failure swallowed (low, verified); `extension.ts:26` per-file read failure silently yields empty config layer (low, verified); `procRun.ts:32` POSIX-only process-group kill, no SIGKILL escalation (low, unverified).
- **vscode host**: headlines 1–2 aside — `extension.ts:41`/`76` (see above); `host.ts:20`, `routes.ts:89,114` (see above).
- **atlassian** (new module): see regression section; plus `client.ts:37` `reader.cancel()` failure ignored (low, verified).
- **business-policy**: `secretScan.ts:102` `/[\s]/` superfluous group in a hot loop (low, verified).
- **channels**: `nodeSpawn.ts:155` temp-dir `rm()` failure swallowed (low, verified).
- **diagnostics**: `debug.ts:39` dense single redaction regex whose two-pass interaction is only inferable (low, verified).
- **engines**: `mcp.ts:125` MCP catch ends response with bare 500, no body, no log (low, verified).
- **session**: `child.ts:99` `String(args.report)` + cast instead of a runtime-narrowed guard (low, verified).
- **tools**: `policy.ts:19` fragile shell-allowlist regexes (`HARMLESS_REDIRECTS`, per-program `WRITE_FLAGS`) — the bypass is reproduced (headline 2); add regression tests for bypass shapes and consider a real parser.
- **webview**: `segments.ts:16` `appendDelta` mutates a ChatItem in place (low, unverified — confirm `mutateAssistant` doesn't share the item with a prior render); `stateReplies.ts:161` copy-paste doc comment on `onSidecarReady` (low, verified); `:165` re-posts the full load-time request sequence (low, verified); `stateHandlers.ts:130` `ev as { event?: … }` cast bypasses the RunEvent type (med, verified).
- **sidecar**: `debugSink.ts:108` `flush()` drops buffered lines on write failure (deliberate "never throws" policy; add a breadcrumb); `host.ts:42` `log()` bypasses the `call()` reverse-RPC pattern (low, verified).
- **scripts**: `analyze-debug-log.mjs:118` positional `--gap` parsing (low, unverified); `:18` lossy escape unescape (low, unverified); `check-boundaries.mjs` / `rewrite-imports.mjs` double-quote-only import regexes (med, recurring since v2).

## Healthy areas (10/10 or near, no findings)

kernel, ledger, models, permissions (scanner aside), context, slash, business-policy (mostly), config, catalog, interaction, tools (most files), session (most files), engines (most), protocol, sidecar (rpc/main), atlassian (adf-md, credentials, format, jira, storage-xml), setup (assign, rank, recommend*, conformance*, probe, session, sessionFiles, settingsEscalation), slash, tasks (most), webview (markdown, wizard*, slashMenu, composerController, removalImpact, rolesSection, skillsSection, security), evals (fixtures, swebench parsers, results, runner mostly), roles-skills, scripts (most).

## Recommended next steps
1. Fix `splitShellPrograms` quote-handling for env-assignment values (`modules/permissions/src/shell.ts`) — one fix closes both the grant auto-approve bypass and the read-only role bypass; fix the characterization test at `shell.test.ts:31` and add bypass-shape regression tests.
2. Split `modules/atlassian/src/confluence.ts::getPage` (complexity 11) to unblock `check:functions`.
3. Fix the `readGuard.ts` / `outputCap.ts` trim-marker mismatch (open since 2026-12-01) — shared constant + regression test.
4. Make `smoke.ts::bounded()` self-cleaning (clear timer inside `onAbort`).
5. Stop checking in `hosts/vscode/webview/webview.js`; regenerate from `packages/webview`.
6. Re-run `pnpm test:scripts` (not run this pass) and record which of the 27 workspace projects was skipped by typecheck/build.
7. Decide the `range.js` fixture semantics (test whichever is intended).
8. Investigate the mid-run `docs/health_reports/` deletions (restored, cause unknown).

## Unrun gates
- JetBrains JCEF e2e (`./gradlew test -Pe2e`) — needs display/xvfb.
- `pnpm test:scripts` — not run this pass.
- Per-package `tsc`/`vitest` inside auditor batches — denied by the read-only role; covered at repo level by `pnpm -r typecheck`/`build`, `test:coverage` and `gradlew test koverVerify`.
