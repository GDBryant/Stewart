# Repository Code Health Report

Date: 2026-12-02

## Scope and method

Whole-repository audit via parallel auditors (project-health workflow), 361 in-scope files / ~30,500 LOC / 46 batches, plus the project's own structural gates run fresh on 2026-12-02. Kotlin host audited by full read; TypeScript/JS modules by read + CodeMetrics lexical scan. No clone detector or semantic cohesion analyzer; scores are heuristic auditor judgement (bands: Green ≥9.5, Yellow 7.0–9.4, Red <7.0). Nine auditor batches initially failed citation validation and were retried; all scopes ended up fully covered (358/358 merged scopes checked, 0 not checked).

## Gate results (fresh run 2026-12-02)

| Gate | Result |
|---|---|
| `check:layers` | ok — 19 modules, single-entry exports, no layer violations |
| `check:boundaries` | 0 violations; **2 size warnings** (down from 10 on 2026-12-01): `modules/setup/src/probe.ts` (309), `packages/webview/src/state.ts` (306) |
| `check:cycles` | no violations (295 modules, 706 dependencies) |
| `check:tsrefs` | all tsconfig references in sync |
| `check:docs` | ok (v3.1.6, 19 modules) |
| `check:functions` | 0 offenders (≤40 LOC, complexity ≤10, depth ≤3, ≤4 params) |
| `pnpm -r test` | **pass** — all workspace packages green (≥1,072 tests in the captured window: engines 200, session 245, setup 190, core 165, evals 149, sidecar 57, hosts/vscode 66; remainder passed in the same exit-0 run) |
| `test:coverage` | not re-run this pass (last verified 2026-11-29) |
| JetBrains `./gradlew test koverVerify` | not run (JCEF needs display) |

## Overall score

**9.6/10 (Green)** — coverage complete; findings are med/low maintainability items in an otherwise clean codebase. Lexical measurements: no file >500 LOC; 2 functions >60 lines (one of them a 1,764-branch function inside `hosts/vscode/webview/webview.js`, a minified third-party bundle — treat as opaque artifact, never hand-edit); 47 functions with branches >10; 5 suppressions.

## Per-area audit results

- **modules (business-policy, catalog, channels, code-health, config, context, diagnostics, engines, interaction, kernel, ledger, models, permissions, roles-skills, session, setup, slash, tasks, tools)**: Green overall (9–10 per file). Med findings:
  - `modules/session/src/history.ts:165` — `quarantine()` deletes the original file even when the `.corrupt` backup write fails — data-loss risk; only delete after a successful backup (verified).
  - `modules/session/src/history.ts:165`, `healthJobs.ts:29`, `functionTask.ts:30` — silent JSON.parse catches / closure-mutated ctx (verified).
  - `modules/channels/src/claude/adapter.ts:75` and `claudeProbe.ts:52` — timeout paths `proc.kill()` and return without awaiting `proc.done`; possible detached child-process handle (verified).
  - `modules/tools/src/types.ts:189` — `ToolRegistry` mixes registry, role guard, resolution and validation; `policy.ts:101` `WRITE_TOOLS` duplicates `PATH_TOOLS` (verified).
  - `modules/models/src/caps.ts:66` — `Record<string, unknown>` cast bypasses `ModelCaps` typing (verified).
  - `modules/kernel/src/events.ts:29` — subscriber errors swallowed in `.catch(() => {})` (med).
  - `modules/engines/src/loopGuard.ts:52` — 13 branches in `record` (measured); `mcp.ts:36` `gateCall` mixes preview/approval/error (med).
  - `modules/tasks/src/changesManifest.ts:58,68` — unguarded `JSON.parse` on manifest content (verified).
  - `modules/setup/src/session.ts:48` — draft loaded via `JSON.parse` cast with no schema validation (verified).
  - Low nits: silent catches in `changedMerge.ts:15`, `child.ts:179`, `setup/sessionFiles.ts:19`, `setup/setupContext.ts:99`; non-null assertions in `session/plan.ts:147,158`, `planDrive.ts:61`, `policyGate.ts:48`; `session/persist.ts:42` bulk-deletes the session directory contents.
- **modules/roles-skills, modules/slash, modules/context, modules/kernel (mostly)**: clean (10/10). Only `slash/commands/index.ts:8` self-referential registry closure and `init.ts:85` fire-and-forget `ask().then()` (low).
- **packages/core**: Green. Lows only: casts in `handlers/config.ts:159,161`, `handlers/models.ts:174`; `handlers/util.ts:76` WeakMap keyed on object identity; `probeLoop.ts:64` unused `deps.clock`.
- **packages/protocol**: `index.ts:193` — hand-maintained `METHODS` array duplicates `CoreRequests` keys (drift risk, med, verified).
- **packages/sidecar**: clean (10/10).
- **packages/evals**: Green (9.4–10). Fixture "bugs" in `fixture/base` (`cart.js` double discount, `range.js` off-by-one) are intentional eval fixtures, not production defects. Lows: `swebench/docker.ts:29` SIGKILL without graceful SIGTERM; `kit.ts:135` shell env interpolation; duplicated GIT constant in `run.ts:35`/`workspace.ts:11`.
- **packages/webview**: Green (8–10). Meds:
  - `SetupWizardModel.ts:19` — ~10 closure-captured `useState` vars (auditor-rated high, scored Yellow 8) — split into per-step models or a reducer.
  - `channelExtra.tsx:53` — `saveFile` rewrites channels.yaml with only `{version, items}`, dropping other top-level keys; secret store update is not atomic with file save (verified).
  - `state.ts:270` — `assistantFor` mutates `this.state.items` directly, bypassing the `patch` funnel (verified).
  - `state.ts:22` — `Store` god object (305 LOC, 46 fns) — facade/delegates suggested (low).
  - `bridge.ts:212` — fallback bridge silently drops all messages (low).
- **hosts/vscode**: Green. Lows: `host.ts:20` non-null assert on `workspaceFolders![0]`; `messageDispatcher.ts:11` swallowed rejection; `procRun.ts:32` SIGKILL semantics on Windows unconfirmed; `vitest.config.ts` excludes extension.ts/host.ts from coverage. `webview/webview.js` is the minified third-party bundle (opaque).
- **hosts/jetbrains (Kotlin)**: Green/Yellow. Meds:
  - `webview/WebviewRouter.kt:33` — `route()` 120 lines / 11 branches (the Kotlin hotspot) — extract per-type handlers (verified by read).
  - `StewartProjectService.kt:77` — `ensureStarted` 11 branches (measured).
  - `sidecar/NodeFetcher.kt:257` — destructive `deleteRecursively()` in `moveInto` (med, unverified).
  - `webview/StewartPanel.kt:79` — JSON object interpolated directly into executed JS string (low, verify escaping).
  - Lows: exception-retry loops in `ProcessRegistry.kt:77,88`; broad `Throwable` catch in `HostRequestHandler.kt:161` and `SidecarSupervisor.kt:205`; swallowed subscriber exceptions in `Link.kt:172`.

## Regression scan vs prior reports

| Prior finding | Status |
|---|---|
| 2026-12-01: 10 size warnings | **Improved** — now 2 (`probe.ts` 309, `state.ts` 306); session.ts/taskRun.ts/assign.ts/rolesSection.tsx/stateHandlers.ts no longer in the 300–500 zone |
| 2026-12-01: `StewartProjectService.kt` 78-LOC/15-branch function | **Improved** — now an 11-branch function (measured); `WebviewRouter.route` is the current Kotlin hotspot |
| 2026-12-01: coverage unverified for ~2 weeks | **Still open** — `pnpm test:coverage` and `./gradlew test koverVerify` not re-run this pass; last verified 2026-11-29 |
| 2026-11-29: `code-health` branch coverage 89.06% (<90% target) | **Unverified** — coverage not re-run |
| 2026-11-24 shell-splitting / path-confinement bypasses | **Held** — no regression observed in permissions/projectPaths audits this pass |
| 2026-12-01: `session.ts`/`taskRun.ts` growth | **Fixed** — both back under the 300-line warning line |

## Top issues to fix (feeds the improvement plan)

1. **`history.ts` quarantine data-loss path** — delete only after a successful `.corrupt` backup.
2. **Webview state model** — split `SetupWizardModel.ts` state and route `state.ts:270` mutation through `patch`; `Store` god object into a facade with delegates.
3. **Kotlin `WebviewRouter.route`** — 120-LOC dispatcher; extract per-message handlers.
4. **Protocol drift risk** — derive `METHODS` from `CoreRequests` in `packages/protocol/src/index.ts:193`.
5. **Channel probe cleanup** — await `proc.done`/drain stdout on timeout paths in `adapter.ts:75` / `claudeProbe.ts:52`.
6. **Coverage re-verification** — run `pnpm test:coverage` and `./gradlew test koverVerify`; last verified 2026-11-29.
7. **Low nits batch** — unguarded `JSON.parse` in `changesManifest.ts` / `setup/session.ts` / `scripts/sync-tsrefs.mjs:28`; silent `.catch(() => {})` sites; duplicated constants (`WRITE_TOOLS`/`PATH_TOOLS`, GIT string in evals).

---

*Generated by the project-health workflow (46 parallel audit batches + project checks); raw merged output at `.stewart/reports/health-run-1.md`.*
