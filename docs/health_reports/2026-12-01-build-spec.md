# Build Spec — Code-Health Improvement Plan

Date: 2026-12-01 (revision 3). Companion to the [improvement plan](2026-12-01-improvement-plan.md) and [health report](2026-12-01-code-health.md). Line numbers are as of 2026-12-01 and locate code only.

## Contract (every PR)

- One ownership boundary per PR; buildable and green on its own.
- No new package edges, runtime dependencies, protocol changes or changes to names exported from any `api.ts`. An `api.ts` may re-point an export to the file that now owns the symbol.
- S2–S4 and S6 are moves: no logic edits, no renames of moved symbols. Only S5 changes behavior.
- New files never import the file they were split from. Shared types go in a `*Types.ts` leaf (existing convention: `childTypes.ts`, `stateTypes.ts`, `probeTypes.ts`).
- Tests: positive and negative cases at each changed seam (listed per step). Existing tests keep passing unmodified except for import paths and, in S3, `store.composer` call sites.
- Gates per PR: the package's tests, `pnpm -r typecheck`, `pnpm check:layers`, `pnpm check:cycles`, `pnpm check:boundaries`, `pnpm check:functions`, `pnpm test:coverage` for the touched package. Full CI must be green before merge.
- Docs: `docs/ai_docs/ARCHITECTURE_NOW.md` updated in the same commit when file ownership named there changes; `docs/ai_docs/PROGRESS.md` on each step's final commit.
- Size numbers below are estimates. Missing one is not a failure; weakening a gate is.

## S0 — Baseline

Run on the pre-change revision: `pnpm -r build`, `pnpm -r test`, `pnpm test:coverage`, `pnpm test:scripts`, all six `check:*` gates, `./gradlew test koverVerify`.

Record in `docs/health_reports/2026-12-XX-baseline.md`: commit, Node/JDK versions, pass/fail per command, per-package line/branch coverage, Kover line/branch and its class exclusions, the warning paths with line counts, and every command that could not be run with the reason. Add the file to `AGENTS.md` only if a new doc category is created (it is not; `docs/health_reports/` is already referenced).

A failing gate is fixed in its own PR before the step that touches that package. Floors stay 90 line / 80 branch; no new exclusions.

## S1 — Soft-warning ratchet

Files: `scripts/check-boundaries.mjs`, `scripts/check-boundaries.test.mjs`, `scripts/boundaries.json`, `AGENTS.md` (command description), `ARCHITECTURE_NOW.md` if it describes the gate.

- `scripts/boundaries.json` gains `softAllow: [{ "path": "...", "reason": "..." }]`, seeded with the 10 paths in the S0 baseline. Reason for nine: `split in S<n> (2026-12-01 plan)`; for `modules/setup/src/probe.ts`: `9 lines over; registry and execution are one unit`.
- New pure export `softFindings(warnPaths, softAllow)` → `{ unlisted: string[], stale: string[] }`. `unlisted` = over `softLines` and not listed; `stale` = listed and not over `softLines` (or missing).
- `main()` adds `soft <path>` for each unlisted and `stale-softAllow <path>` for each stale to the violations it already fails on. These never enter `boundaries.baseline.json`; `--update` must not absorb them. Hard limit, baseline and `forbidden` behavior unchanged. Listed warnings still print.
- Tests (`node --test`): listed over-soft path passes; unlisted over-soft path is reported; listed path under soft is reported stale; listed path that no longer exists is stale; empty/absent `softAllow` reports every warning; a `.kt` path is treated like `.ts`.
- Acceptance: `pnpm test:scripts` green; `pnpm check:boundaries` exits 0 on the seeded list; adding a 301-line file locally makes it exit 1; removing a seeded entry makes it exit 1.

From here on, every split PR removes its file's `softAllow` entry in the same commit.

## S2 — Session (two PRs)

### S2a — task types and verification

| New file | Owns | Moved from `taskRun.ts` |
|---|---|---|
| `modules/session/src/taskTypes.ts` | Task runner contracts | `TaskSpec`, `TaskDeps`, `TaskResult`, `Verify`, `Loop`, `Ctx` (lines 23–106) |
| `modules/session/src/taskVerify.ts` | Running the contract check for one attempt | `inputFor`, `gateCommand`, `pathRuleFor`, `verify` (lines 108–148) |

- `taskRun.ts` keeps `runTask`, `turnsFor`, `UNBOUNDED_TURNS`, `attempt`, `escalate`, repair, interactive retry, chain/divert, `result`, `finish`. It imports `verify` from `taskVerify.ts`.
- Internal importers (`child.ts`, `childTypes.ts`, `healthJobs.ts`, `planDrive.ts`, `runEvents.ts`, `session.ts`) take task types from `taskTypes.ts` and `Contract`/`ContractCommand` from `turnState.ts`; delete the re-export at `taskRun.ts:21`.
- Estimate: `taskRun.ts` ≈ 260.
- Tests (add where missing in `modules/session/test`): contract read at verify time (a `set_check` made mid-attempt is honored); denied contract command yields `command_denied` evidence and a failed check; `whenChanged` command skipped when nothing changed; abort during verify returns `cancelled`; `check.result` is emitted once per verify, before `run.escalated`.

### S2b — lead-turn assembly

| New file | Owns | Moved from `session.ts` |
|---|---|---|
| `modules/session/src/sessionTypes.ts` | Service contracts | `SessionDeps`, `SendRequest` (`api.ts` re-points the type export) |
| `modules/session/src/sessionTurn.ts` | What one lead turn is made of | `TurnWork`, `turnWork`, `taskDeps`, `task`, `drainSteers`, `compact` |

- `sessionTurn.ts` exports functions taking a `TurnEnv`: the `SessionDeps` fields plus `history(): Promise<ChatHistoryStore>`, `ledger(): Promise<RunLedger>` and `persist(w)`. It does not hold state and does not import `session.ts`.
- `SessionService` keeps: `send`/`cancel`/`steer`, `enqueue`/`chains`/`active`, `runTurn`, `resumeRun`, `drive`, `finish`, `requeueSteers`, the lazy history/ledger caches, revert/diff/plan/resume/clear/delete, `emitCost`.
- Order to preserve: user message pushed → `stepSave` → `run.started` → task → persist → requeue steers → finish; before each model turn compaction runs first, then steer drain; `steerable` is set from the first chain agent before the task starts.
- Estimate: `session.ts` ≈ 290.
- Tests: fresh turn and resumed plan turn emit the same event sequence as before (snapshot the `kind` list in an existing harness test before the move, assert equal after); steer accepted mid-run lands as a guidance-marked user message at the next model turn; steer on an `ownContext` engine is refused; undrained steers requeue on success and are dropped on cancel; failed health verdict turns a `done` task into `failed`.

Acceptance (both): `pnpm --filter @stewart/session test`; exported names of `modules/session/src/api.ts` identical (`tsc` declaration diff of `dist/api.d.ts`, ignoring source paths); gates per Contract; both `softAllow` entries removed.

## S3 — Webview (three PRs)

### S3a — reply handlers

- `HandlerHost` moves to `stateTypes.ts`.
- New `packages/webview/src/stateReplies.ts`: class holding the `ReplyHandlers` map (`stateHandlers.ts:46–87`) and its handlers `onBypass`, `onChannelResult`, `onReviewResult`, `onRecommendResult`, `onRefreshResult`, `onSidecarReady`, `onErrorReply`, `onHistoryMessages`, plus `refreshSummary`. `planCardItem` is used by both sides: move it to a leaf (`runFinished.ts` or `segments.ts`, whichever already owns plan/item shaping; else a new `planCard.ts`).
- `StoreHandlers` keeps `onInbound`, event map, `pendingTools`, and delegates non-event messages to the reply class. Unknown message types remain ignored (`Object.hasOwn` guard).
- Estimate: `stateHandlers.ts` ≈ 250.
- Tests: every reply type still routes (table test over the `Reply["type"]` union — compile-time exhaustive map stays); unknown type and prototype-key type (`"constructor"`) are no-ops; `sidecar.ready` re-posts `ready`, `permissions.bypass`, `slash.list`, `config.get` in that order; bypass-on auto-approves pending approvals.

### S3b — composer controller

- New `packages/webview/src/composerController.ts` (the component file `Composer.tsx` already exists): `submit`, `send`, `sendNow`, `knownSlash`, `steer`, `onSteerResult`, `steerTimeout`, `setDraft`, `rejectAttachment`, `addImage`, `removeImage`, the `steerInFlight`/`steerTimer` fields, `STEER_REASONS`/`steerReason`, and a `reset()` for `chat.cleared`.
- It receives capabilities, not the `Store`: `getState`, `patch`, `post`, `nextItemSeq`, `appendUser`, `enqueue`. `appendUser` and the sequence counters stay in `Store` (shared with `Outbox`).
- `Store` exposes it as `readonly composer`, the same way it exposes `readonly queue`; components and tests call `store.composer.submit(...)` etc. No delegating stubs.
- `Store.onInbound` order is unchanged: handlers → steer result → outbox result → `run.started`/`run.finished` outbox hooks → `chat.cleared` (composer reset, outbox clear, `steerPending: false`).
- Estimate: `state.ts` ≈ 300–310. If still over 300, keep its `softAllow` entry with reason `thin bridge-command facade; no cohesive group left` — do not carve further.
- Tests (`steer.test.tsx`, `composerDraft.test.tsx`, outbox tests cover most; add what is missing): idle Enter sends; busy Enter steers; busy Ctrl+Enter queues; busy known slash command queues; non-empty outbox captures Enter; steer rejected → queued with warning (leading `/` escaped); steer timeout restores text and images up to the image cap; image over 5 MB and image beyond the count cap are rejected; `chat.cleared` cancels the steer timer.

### S3c — role editor form

- New `packages/webview/src/RoleEditorForm.tsx`: `RoleAgentField`, `CsvField`, `ToolPicker`, `TurnBudgetField`, `SkillTicks`, `RoleEditForm` (`rolesSection.tsx:26–125`). `roleNeedText` moves with them if only they use it. `agentsForRole`, cards, actions, delete confirm, `activeLeadId`, `RolesSection` stay.
- Estimate: `rolesSection.tsx` ≈ 235.
- Tests: existing `rolesDelete.test.tsx` unchanged; add save payload for an edited role (agent, secondary, tools, turn budget, skills) and that no agent candidates shows the hint and disables the pickers.

Acceptance (all): `pnpm --filter @stewart/webview test`; `packages/webview/src/index.tsx` unchanged; gates per Contract; `softAllow` entries removed (or `state.ts` reason updated).

## S4 — Setup, tasks, core (three PRs)

| PR | New file(s) | Moves | Stays |
|---|---|---|---|
| Setup | `assignTypes.ts` (leaf: `Candidate`, `ScoredAssignment`, `Unfilled`, `Profile`, `RoleMeta`, and helpers both sides need such as `modelSizeB`/`effectiveSize`), `assignScore.ts` | `SCORE_WEIGHTS`, `Term`, `term`, `sizeScore`, `capabilityScore`, `contextScore`, `localityScore`, `perfScore`, `qualScore`, `costScore`, `hardwareWarnings`, `score` (`assign.ts:84–92, 155–283`) | Profiles, eligibility/refusals, `scoreAssignments`, `proposeSecondary`, `bestFor`, tie-breaks |
| Tasks | `changesTypes.ts` (leaf: `Ctx`, `Baseline`, `CpPaths`, `ChangeTracker`, `UNAVAILABLE`), `changesManifest.ts` | `manRead`, `manifestPath`, `scan`, `manBegin`, `manDiff`, `manRestore` and the manifest-only constants (`SKIP`, `MAX_FILES`, `MAX_BYTES`, `LIST_CAP`, `sha256`) | Git backend, backend dispatch, the serialized queue, `changeTracker`, dispose, `probeGit` |
| Core | `handlers/channelProbe.ts` | `handleChannelTest`, `cursoryReasoningCheck`, `handleChannelProbe`, `withBenchPerf` (`handlers/setup.ts:160–238`) | Wizard session handlers, recommend, approve/undo, `handleHello` |

- `handlers/setupProbe.ts` already exists and owns the wizard quick-probe runner; do not merge into it or reuse its name.
- Module `api.ts` files may re-point exports; exported names are identical.
- Estimates: `assign.ts` ≈ 230, `changes.ts` ≈ 240, `handlers/setup.ts` ≈ 260.
- Tests:
  - Setup: before the move, snapshot `scoreAssignments` output (score, `why`, `warnings`, unfilled reasons) for the existing fixtures; assert identical after. Negative: candidate failing each refusal (qualification, context, capability, perf) is never scored.
  - Tasks: manifest backend begin/diff/read/restore on a non-git fixture; over-limit scan returns `unavailable`; missing or unparseable manifest → `read` undefined, `diff` undefined; git backend tests unchanged; operations stay serialized (a slow `begin` delays a following `diff`).
  - Core: `channel.test` success and failure payloads; `channel.probe` cache hit vs `force`; bench decoration keeps a prior `perf` when bench is off; unknown channel error unchanged.
- Acceptance: the package's filtered tests; gates per Contract; one `softAllow` entry removed per PR; `probe.ts` entry remains.

## S5 — Sidecar lifecycle (one PR, behavior change)

File: `hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarSupervisor.kt`; tests in `SidecarSupervisorTest.kt` (existing `Rig` with injectable `launcher`, `clock`, `schedule`).

Rules:

1. **Generation.** Each `start()` reserves a new generation under the lock (after the existing state/disposed/crash-window checks) and launches outside the lock. The launched process/link is installed only if that generation is still current and the supervisor is not disposed; otherwise the process is killed, the link closed, and nothing is announced. `dispose()` and `restart()` invalidate the current generation.
2. **Identity.** The exit waiter, `Link.onClose` and every scheduled retry carry the generation that created them and are no-ops for any other generation. Duplicate exit for the same generation is a no-op.
3. **State under the lock.** Every read-modify-write of `state`, `link`, `process`, `startTimes`, `restartAttempt`, `spawnedAt`, `lastError`, `disposed` happens under `lock` — including `onClose` (today unlocked at line 86) and the retry timer body (line 119). `link` and the callback fields are `@Volatile` for the unlocked readers (`request`, `notify`, delivery).
4. **Effects outside the lock.** `launcher.launch`, `schedule`, `Link.start`/`close`, process kill, and `onStateChanged`/`onLinkReady`/`onExit` are invoked after the lock is released. A transition computes its effects under the lock and the transitioning thread delivers them in order afterwards.
5. **Delivery guarantee (and its limit).** Effects of one transition are ordered. Effects of different transitions on different threads may interleave; callbacks must use the value passed to them, not re-read `supervisor.state`. A callback may arrive for a link that was retired a moment earlier; that is safe because `Link` fails closed. No readiness is ever delivered for a launch invalidated before install.
6. **Unchanged.** Crash-window budget → `DEGRADED`; backoff `500ms << attempt` capped at 30 s; backoff reset after a >10 s run; no retry after a clean exit; launch failure sets `lastError` and schedules a retry; `restart()` clears the window; `dispose()` is idempotent. `onExit` still fires once per real exit. Caller thread for `start()` and the wire protocol are unchanged.

Observable change to document in `ARCHITECTURE_NOW.md` §1: callbacks run without the supervisor lock, and `onExit` observers see the post-exit state.

Tests (latches/barriers with bounded waits; no sleeps as assertions):

- Dispose while `launch` is blocked on another thread → released process is killed, no `onLinkReady`, final state `STOPPED`, no retry scheduled.
- Two threads call `start()` concurrently → exactly one launch.
- Old-generation exit arriving after `restart()` installed a new process → new link and `RUNNING` state intact, no retry scheduled.
- Stale retry timer fired after a successful `restart()` → no second launch.
- `onClose` of a retired link → no state change.
- A thread blocked inside `onStateChanged` (and, separately, `onLinkReady`, `onExit`) does not prevent another thread from completing `dispose()` within the bound.
- `onExit` handler calling `restart()` → ends `RUNNING` with exactly one live process and no second launch from the stale retry (today the re-entrant `restart()` is silently ignored because state is still `RUNNING`).
- All existing tests in the file pass unmodified.

Acceptance: `./gradlew test koverVerify` green; no call to an external callback, launcher, scheduler or `Link` method lexically inside `synchronized(lock)` (review item); JCEF e2e workflow dispatched on the PR branch and green.

## S6 — Startup flow extraction (after S5)

- New `hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarStartup.kt`: a platform-free function/class (no `Project`, `Task`, `ApplicationManager`) that runs the decision flow of `ensureStarted()` lines 102–137 against injected functions: `resolve(): Pair<File, Boolean>`, `canceled(): Boolean`, and a sink with `onCancelled()`, `onResolveFailed(e)`, `onReady(node, downloaded)`, `onInstallFailed(e)`.
- Flow to preserve exactly: resolve throws and cancelled → `onCancelled`; resolve throws otherwise → `onResolveFailed`; resolved but cancelled → `onCancelled`; resolved → `onReady`; `onReady` throws → `onInstallFailed`. Each terminal path fires exactly one sink call.
- `StewartProjectService` keeps: the `startInProgress` latch (released in every sink path, as today), stale-supervisor disposal, the `Task.Backgroundable` shell (progress text, `queue()`), `startSupervisor` on the EDT with its cancel re-check, the `installed` identity check in `onCancel`, `disposeSupervisor`, notifications. Messages and notification types are unchanged (cancel is neutral; resolve failure → `notifyStartupFailure`; install failure → "Stewart sidecar failed to start").
- `StewartProjectService` stays Kover-excluded (IDE shell); `SidecarStartup` is not excluded, so Kover counts it; its tests cover every path.
- Not unit-tested, by design: the EDT `installed === supervisor` guard stays in the excluded service; it is unchanged code, covered by review and the e2e run.
- Tests (`SidecarStartupTest.kt`, plain JUnit): one test per flow path above, each asserting the single sink call and that no other sink method fired; `canceled` flipping between resolve and ready takes the cancelled path.
- Estimate: `StewartProjectService.kt` ≈ 285, `ensureStarted()` ≈ 35 lines.
- Acceptance: `./gradlew test koverVerify` green; `RestartActionTest` unchanged and green; `softAllow` entry removed; Kover exclusion list unchanged.

## S7 — Docs and integrated proof

- `modules/engines/README.md`: Purpose line still says `claude-code` is "step 2, not built"; Surface omits `claudeCodeEngine`, `runFunction`, `startMcp`. Align with `src/api.ts`. Check the other module READMEs' Surface/Owns lines against their `api.ts` and fix only real drift.
- `ARCHITECTURE_NOW.md`: file names cited for session (`taskRun.ts`, `session.ts`), webview state, setup scoring, tasks tracker, core handlers and §1 JetBrains host reflect the new owners; `Last updated` line bumped. `PROGRESS.md`: one entry for this plan.
- Final gate on the merged revision: full `ci.yml` (both jobs) green and one green run of `e2e.yml`.
- `docs/health_reports/2026-12-XX-followup.md`: S0 vs final for tests, coverage per package, Kover, warning paths; remaining `softAllow` entries with reasons (target: `probe.ts`, possibly `state.ts`).

## Step order

`S0 → S1 → { S2a, S2b, S3a, S3b, S3c, S4 ×3, S5 } → S6 → S7`. Steps in braces are independent; S2b after S2a and S3b after S3a only to avoid rebases. Stop when S7 passes; no further cleanup rides along.
