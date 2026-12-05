# Repository Code Health Report

Date: 2026-12-05

## Scope and method

Whole-repository audit via parallel auditors (project-health workflow), 363 in-scope files / ~30,700 LOC / 46 batches, plus the project's own structural gates run fresh on 2026-12-05 and `pnpm -r test`. Kotlin host audited by full read + metrics (not compiled this pass); TypeScript/JS by read + CodeMetrics lexical scan. Scores are heuristic auditor judgement (bands: Green ≥9.5, Yellow 7.0–9.4, Red <7.0). Two auditor batches initially failed citation validation and were retried; all scopes ended up fully covered (363/363 merged scopes checked, 0 not checked).

## Gate results (fresh run 2026-12-05)

| Gate | Result |
|---|---|
| `check:layers` | ok — 19 modules, single-entry exports, no layer violations |
| `check:boundaries` | 0 violations; **2 size warnings** (unchanged from 2026-12-02): `modules/setup/src/probe.ts` (309), `packages/webview/src/state.ts` (306) |
| `check:cycles` | no violations (297 modules, 710 dependencies) |
| `check:tsrefs` | all tsconfig references in sync |
| `check:docs` | ok (v3.1.7, 19 modules) |
| `check:functions` | **3 failures — all in one function, new since 2026-12-02**: `modules/engines/src/nativeLoop.ts::run` complexity 12 > 10, depth 4 > 3, lines 52 > 40 |
| `pnpm -r test` | **pass** — 0 failures across all 25 workspace packages (captured: session 248, setup 191, core 165, evals 149, hosts/vscode 66, sidecar 57; remainder passed in the same exit-0 run) |
| `test:coverage` | not re-run this pass; existing `coverage/` dirs stale (Dec 1–2) |
| JetBrains `./gradlew test koverVerify` | not run (JCEF needs display) |

## Overall score

**9.7/10 (Green)** — coverage complete; findings are med/low maintainability items plus one likely user-visible bug. Lexical measurements: no file >500 LOC; 1 function >60 lines and 1 >120 lines (both inside `hosts/vscode/webview/webview.js`, a checked-in minified bundle — treat as opaque artifact); 48 functions with branches >10, 21 with >15; nesting ≥4 in 8 functions; 5 suppressions (1 false positive — `@ts-ignore` text inside a skill-body template literal in `modules/roles-skills/src/defaults/pipelineSkills.ts:72`).

## Headline findings

- **LIKELY BUG** `modules/engines/src/readGuard.ts:4` — trim-marker mismatch: `stillInContext` checks for `"[Stewart: tool result truncated"` but `outputCap.ts` emits `"[output truncated:"` / `"[truncated"`. Trimmed tool results are never recognized as trimmed, so read-dedup wrongly serves a stub "already read" note instead of content (verified by read; no shared marker exists per repo-wide search). Fix: one exported constant shared by both files + regression test.
- **NEW GATE FAILURE** `modules/engines/src/nativeLoop.ts::run` — the only `check:functions` offender in the repo (complexity 12, depth 4, 52 lines) and also flagged by the auditor for low cohesion (abort checks, budget nudge, model turn, salvage/drop, fake-call retry, guard trip, turn limit all in one generator). Extract phase helpers/generators; this unblocks the function-limits gate that was green on 2026-12-02.
- **God classes / low cohesion** (med): `ManagedChannel` in `modules/channels/src/registry.ts:15` (28 methods mixing semaphores, circuit breaker + backoff, policy screening, secret custody, streaming with reasoning retry, image gen, pricing, caps); `ChildRunner` in `modules/session/src/child.ts:32` (286 LOC, 27 methods across delegation, agent selection, channel admission, permission gating, turn execution, health tracking); `packages/webview/src/Composer.tsx` (277 LOC: slash menu, key handling, image attachment, outbox, busy-run actions).
- **Checked-in minified bundle** `hosts/vscode/webview/webview.js` — ~276 KB single line, unauditable as source; build from source and exclude from check-in.

## Per-area findings

### Complexity hotspots (branches >10 / depth ≥4, measured)
`hosts/jetbrains/.../host/ProcessRegistry.kt:42` (11); `StewartProjectService.kt:77` (11); `modules/channels/src/claude/claudeProbe.ts:30,38` (12 each); `modules/engines/src/loopGuard.ts:52` (13 — recurring since 2026-12-02); `modules/engines/src/nativeLoop.ts:19` (see above); `scripts/check-functions.mjs:35,115` (12/15); `scripts/check-layers.mjs:10` (14); `scripts/analyze-debug-log.mjs:30` (11).

### Behavior / correctness risks (verified by read, behavior unexercised)
- `packages/webview/src/SettingsView.tsx:51` — `useAgentChannelTests` useEffect omits `store` from deps (stale-closure risk, med).
- `packages/webview/src/items.tsx:124,128` — hardcoded `"apiKey"` form key decoupled from Field definitions (med).
- `packages/webview/src/SetupWizardModel.ts:43` — silent key collision via spread merge of channelForm/prefs/derived (med).
- `modules/session/src/session.ts:79` — `enqueue` uses `prev.then(fn, fn)`: a prior-chain rejection re-runs the turn as a rejection handler instead of propagating (med, unverified).
- `modules/session/src/taskEvents.ts:31` + `modules/session/src/usage.ts:18` — duplicated cost-accrue/ledger/cap/abort logic (med, verified).
- `packages/core/src/handlers/configCascade.ts:65` — YAML parse errors swallowed to `[]`; corrupt user config silently ignored (med).
- `packages/core/src/handlers/types.ts:13` — CoreDeps imports from 12 `@stewart/*` packages; `util.ts:27` `applyChannelSecret`/`dropChannelSecret` near-identical (extract helper); `core.ts:53` `debug` closes over `secretValues` declared later (works only because callback is lazy).
- `modules/channels/src/registry.ts:198` — method `reasoningRouting` shadows the imported function of the same name; `service.ts:10` `adapterDeps: unknown` loses type safety.
- `modules/setup/src/assignScore.ts:116,68` — duplicated context-probe chain from `assign.ts:39` and loose string indexing of `caps`; `assign.ts:10` `explorer` aliases `lead`'s mutable profile object; `bench.ts:76` probe failures swallowed to `{}`; `session.ts:48` unchecked `as SetupDraft` cast (recurring since 2026-12-02); `session.ts:242` lexical compare of timestamp dir names.
- `packages/evals/src/runner.ts:48` — public mutable `dispatch` field reassigned post-construction; `swebench/instances.ts:21,38` unguarded `JSON.parse` aborts whole dataset load on one bad record; `swebench/grade.ts:32` fragile bracket-count heuristic; `swebench/logParsers.ts:92` closure-captured mutable `prev` (order-dependent); `swebench/docker.ts:53,63` container/image removal errors ignored.
- `modules/kernel/src/events.ts:43` — `key.split(":", 3)` misparses if runId/taskId contains `:` (unverified).
- `modules/engines/src/mcp.ts:55` — `reg.find(name)!` after validate; `nativeMessages.ts:8` silent truncation caps; `session/turnState.ts:78` abort listener never removed if the awaited promise settles first (leak, unverified).
- `packages/sidecar/src/server.ts:30` — `attached` Set never cleared for process lifetime (unverified).
- `hosts/vscode/src/extension.ts:78` — CSP nonce from `Date.now()`; use `crypto.getRandomValues`. `messageDispatcher.ts:11` handler rejection swallowed.
- Kotlin host (static read only): `WorkspaceFiles.kt:220` ignores `File.delete()` return; `rpc/Link.kt:124` char-by-char readLine; `NodeFetcher.kt:266` new `Mac` per `constantTimeEquals` call; `SidecarSupervisor.kt:205` catches `Throwable` in `retire()`; `ProcessRegistry.kt:103,116` swallow `NoSuchElementException` in retry loops; `Env.kt:11` catches `Throwable`; `UserConfigDir.kt:47` empty catch on config migration; `WebviewResources.kt:68` `extractNode` silent no-op on missing binary.

### Low-severity recurring themes
- **Swallowed errors**: `setup/sessionFiles.ts:19`, `session/history.ts:164`, `session/persist.ts:41`, `core/handlers/modelsReprobe.ts:34`, `channelProbe.ts:89`, `setup.ts:219`, `setupProbe.ts:87`, `evals/runner.ts:52` — log or surface instead of silent continue.
- **Type assertions bypassing safety**: `interaction.ts:72`, `events.ts:63`, `models/caps.ts:66`, `tools/types.ts:130` (regex-rewritten error labels), `core/handlers/config.ts:119+`, `evals/qualify.ts:104`, `evals/workspace.ts:43`.
- **Input mutation**: `business-policy/project.ts:76`, `core/probeLoop.ts:17`, `webview/segments.ts:17`, `webview/state.ts:292`, `tools/types.ts:80` (`coerceArgs` mutates caller args).
- **Duplication**: path-relativization in `AddSelectionToChatAction.kt:20` + `HostRequestHandler.kt:137`; `toggleSkill` in `webview/rolesSection.tsx:83,143`; `rolesSection.tsx:112` mirrors core `resolveActiveLead`; `protocol/index.ts:203` METHOD_REGISTRY hand-duplicates every CoreRequests key.
- **Webview misc**: `MessageItem.tsx:50` index as React key; `bridge.ts:215` `MockBridge` shipped in source; `bridge.ts:212` silent no-op bridge fallback; `Composer.tsx:60` module-level mutable WeakMap; `slashMenuModel.ts:3` `OPEN_RE` `*` should be `+`; `wizardDeepThink.ts:40` magic-number score weight; `stateReplies.ts:38` no-op handler.
- **Scripts**: `check-boundaries.mjs:23` and `rewrite-imports.mjs:11` match only double-quoted imports — single-quoted relative imports escape detection/rewriting (med); `sync-tsrefs.mjs:28` unguarded `JSON.parse`, `:76` non-atomic tsconfig rewrite; `gen-update-feed.mjs:20` hardcoded since-build 261; `new-module.mjs:21` hardcoded devDeps versions; `complexity-scan.mjs:59` top-level side effects, not unit-testable.

## Healthy areas (10/10 or near, no findings)
kernel, ledger, models, permissions, context, slash, business-policy (mostly), config (roleMigrate/schema/store/userDir), tools (most files), session (compact*, delegateArgs, taskRun/taskTypes, runEvents, sessionTools), setup (probe, rank, recommend*, cascade, conformance*, smoke*), engines (claudeCode, mcp, nativeModel, fakeCall, exploreGuard, nativeBudget), protocol, sidecar (rpc/main), webview (markdown, stateHandlers, wizardApply/Derived/Shared/Steps, all wizard step views), evals (kit, main, nodeHost, tasks, fixtures), roles-skills (defaults, chain, roleWindow, skills).

## Recommended next steps
1. Fix `modules/engines/src/readGuard.ts` trim-marker mismatch + add a regression test.
2. Split `modules/engines/src/nativeLoop.ts::run` — the only `check:functions` failure in the repo.
3. Run `pnpm test:coverage` to re-verify the 90/80 gates (stale coverage dirs).
4. Run `./gradlew test koverVerify` for the Kotlin host.
5. When touching those files: extract `ManagedChannel` / `ChildRunner` / `Composer.tsx` collaborators.
6. Make `check-boundaries.mjs` / `rewrite-imports.mjs` import regexes quote-agnostic.
