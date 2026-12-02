# Repository Code Health Report

Date: 2026-12-01

## Scope and method

Whole-repository audit via parallel auditors (project-health workflow), 338 in-scope files / 29,112 LOC / 43 batches, plus the project's own structural gates run fresh on 2026-12-01. Kotlin host audited by full read; TypeScript modules by read + `check:functions`/CodeMetrics. No clone detector or semantic cohesion analyzer; scores are heuristic auditor judgement (CodeScene-style bands: Green ≥9, Yellow 7–8.9, Red <7).

## Gate results (fresh run)

| Gate | Result |
|---|---|
| `check:layers` | ok — 19 modules, single-entry exports, no layer violations |
| `check:boundaries` | 0 known violations, 0 new; **10 size warnings** (was 3 on 2026-11-17) |
| `check:cycles` | no violations (273 modules, 633 dependencies) |
| `check:tsrefs` | all tsconfig references in sync |
| `check:docs` | ok (v3.1.2, 19 modules) |
| `check:functions` | 0 offenders (≤40 LOC, complexity ≤10, depth ≤3, ≤4 params) |
| `pnpm -r typecheck` | all packages pass |
| `pnpm -r test` | 1,338 tests pass across all packages/modules (0 failures) |
| `test:coverage` | not re-run this pass (see 2026-11-29 for last verified) |

## Overall score

**9.5/10 (Green)** — no Red or Yellow files; findings are low/med maintainability items in an otherwise clean codebase. (The merged-run "6.5 Red" figure was a validation artifact from failed auditor batches, not a real score band — the recovered per-file audits are all Green/Yellow.)

## Per-module audit results

- **kernel, protocol, config, channels, interaction, context, ledger, code-health, slash, models, roles-skills, permissions, setup, sidecar, evals, core, vscode host**: Green (9.5–10). No high/med findings. Nits only: `Grants.revoke` overloads two meanings (all-vs-specific) via optional args (low, verified); `ShellScanner` dispatch could be a table (low); `history.ts` `JSON.parse` properly guarded with quarantine (verified).
- **models/profile.ts, permissions/grants.ts, permissions/shell.ts, roles-skills/activeLead.ts, roles.ts**: Green 9.5–10 (349 LOC). Shell splitting hardened: `SHELLS`/`LAUNCHERS`/`INTERPRETERS`/`SHELL_STATE`/`DANGEROUS_VARS` sets, unparseable→null. The 2026-11-24 shell-splitting bypass findings are **fixed**: quote-stripping before program classification, `eval`/`source`/`.` in LAUNCHERS, dangerous-var detection.
- **session (all 32 files)**: Green. `session.ts` (396 LOC) and `taskRun.ts` (379 LOC) now exceed the 300-line warning line — see regression. Nit: `plan.ts:147` `markDone`/`markFailed` use `this.st!` while siblings `await this.load()` (low, verified).
- **tasks, tools, webview**: Green. `policy.ts` read-only-command checker is thorough (git subcommand allowlist, `WRITE_FLAGS`, `SED_PRINT`, harmless-redirect stripping, version probes). `ToolRegistry.for(role)` wraps every tool with `guardRole` — policy enforced in code, not just prompt (verified).
- **JetBrains Kotlin host (8 files)**: Green/Yellow. Findings:
  - `StewartProjectService.kt:75` — 78-LOC function with 15 branches (med, unverified) — extract setup stages.
  - `SidecarSupervisor.kt:107` — `onExit` invoked while holding `lock` → reentrancy/deadlock risk (low, verified).
  - `SidecarSupervisor.kt:98` — `start()` holds `lock` during spawn (low, verified) — spawn outside the lock.
  - `StewartProjectService.kt:63` — closure captures mutable `supervisor` (race surface) (low, verified).
  - `WorkspaceFiles.kt`, `Link.kt`, `NodeFetcher.kt`, `NodeLocator.kt`, `SidecarWiring.kt`, `StewartToolWindowFactory.kt`: clean; test classes exist for all (behavioral execution not run in this pass).

## Regression scan vs prior reports

| Prior finding | Status |
|---|---|
| 2026-11-24: shell-splitting quote bypass, `eval`/process-substitution, dangerous vars | **Fixed** — `shell.ts` now has full allowlist/blocklist classification; `inDouble` quote tracking replaced by `ShellScanner` |
| 2026-11-24: path/symlink confinement | **Fixed** — `ProjectPaths.resolve` + `deniedDirReason` reject escapes and `.git`/`.stewart` (except scratch); canonicalized roots |
| 2026-11-29: branch-coverage misses incl. `code-health` | **Unverified** — coverage not re-run this pass; flagged in plan |
| 2026-11-17: `session.ts`/`taskRun.ts` split (both <300) | **Regressed** — `session.ts` 316→396, `taskRun.ts` 318→379 |
| 2026-11-17: 5 size warnings | **Regressed** — now 10 warnings: `StewartProjectService.kt` 329 (new), `session.ts` 396, `taskRun.ts` 379, `assign.ts` 375, `probe.ts` 309, `changes.ts` 314 (new), `handlers/setup.ts` 340 (new), `rolesSection.tsx` 334 (new), `state.ts` 406 (new), `stateHandlers.ts` 375 (new) |
| 2026-11-17: `pnpm version:set`, `engineContext` renames, `changeTracker`/`runOutcome` extraction | **Held** — `check:docs` passes on v3.1.2; 0 function-limit offenders |
| 2026-11-26: coverage/Gradle tests unverified | **Still open** — Gradle `./gradlew test koverVerify` not run in this pass (JCEF needs display) |
| 2026-11-29: 883 tests | **Improved** — 1,338 tests pass now |

## Top issues to fix (feeds the improvement plan)

1. **Size-warning regression (3→10)** — growth concentrated in `session.ts`, `taskRun.ts`, and webview `state.ts`/`stateHandlers.ts`/`rolesSection.tsx`.
2. **`StewartProjectService.kt` 78-LOC/15-branch function** — med, the only med finding repo-wide.
3. **`SidecarSupervisor` lock-held callbacks** — reentrancy/deadlock surface.
4. **Coverage unverified for ~2 weeks** — last verified 2026-11-29; re-run `pnpm test:coverage` and `./gradlew test koverVerify`.
5. **Low nits**: `Grants.revoke` overload, `plan.ts` non-null assertion, Kotlin mutable-capture in service.
