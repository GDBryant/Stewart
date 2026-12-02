# Code-Health Improvement Plan

Date: 2026-12-01 (revision 3)

Evidence: [health report](2026-12-01-code-health.md). Implementation: [build spec](2026-12-01-build-spec.md).

## Goal

Give each hot path one owner and one-way dependencies, and stop the size regression from recurring. Extraction steps preserve behavior; only S5 changes behavior (JetBrains sidecar lifecycle). The 300-line warning finds candidates; it never justifies a split with no ownership gain.

## Report findings corrected by source review

| Report claim | Verified state | Consequence |
|---|---|---|
| Coverage "unverified for ~2 weeks"; `code-health` below branch threshold | Last run 2026-11-29; `code-health` 89.06% branch vs the configured 80% floor (all packages 90 line / 80 branch) | No known coverage failure. S0 re-measures instead of assuming one. |
| Kotlin is not size-gated | `scripts/check-boundaries.mjs` already scans `.kt` under `hosts/*/src` with the same 300/500 limits | No new scanner. |
| `StewartProjectService.kt:63` captures a mutable | The lambda reads the `@Volatile supervisor` field at call time | No change; freezing it would pin a stale supervisor. |
| `SidecarSupervisor` hazard is `onExit` + spawn under the lock | Also `onLinkReady`, `onStateChanged` (via `setState`), `Link.close()` → `onClose`; `onClose` and the retry timer touch state without the lock; exits and retries are not tied to the process that caused them; `link` is read unsynchronized | S5 is a lifecycle redesign with generations, not "move one call". |
| Size warnings regressed 3 → 10 | Confirmed; nothing fails when a file crosses 300 | S1 adds a ratchet. This is the root cause of the top finding. |
| `taskRun.ts:211-378` is a contiguous outcome/repair block | It contains the chain loop; the repair/retry helpers call `attempt`/`verify` | Split verification and types out instead (one-way). |
| Webview state is reducer-based | Class `Store` + typed reply/event handler maps | Split by composer ownership and reply vs. event. |

## Work

| Step | Decision | Evidence of improvement |
|---|---|---|
| S0 | Record a fresh baseline (gates, coverage, Kover, warning paths) before any code change. | Dated follow-up with revision and numbers; real failures fixed separately; no threshold changes. |
| S1 | Ratchet soft size warnings: the 10 current paths are listed with a reason; any other file crossing 300 lines fails CI; a listed file that drops under 300 must be delisted. | Regression cannot recur silently; each split PR shrinks the list. |
| S2 | Session: move lead-turn assembly (turn work, lead task spec, before-model hook) and task verification + task types out of `session.ts` / `taskRun.ts` at one-way boundaries. | Both files delisted; public surface, event order and turn behavior unchanged; no cycles. |
| S3 | Webview: composer controller out of `Store`; reply handlers split from run-event handlers; role editor form extracted. | `stateHandlers.ts` and `rolesSection.tsx` delisted; `state.ts` delisted or kept with a facade rationale; inbound ordering preserved. |
| S4 | Setup scoring, tasks manifest backend, core channel test/probe handlers split in their packages. `probe.ts` stays listed (9 lines over, no ownership gain). | Three files delisted; scores, checkpoint behavior and RPC payloads unchanged. |
| S5 | `SidecarSupervisor`: generation-owned process/link, all external effects outside the lock, all state access under it. | Cross-thread tests: stale launch/exit/timer cannot touch a newer generation; a held callback does not block lifecycle calls. |
| S6 | Extract the platform-free startup decision flow from `StewartProjectService.ensureStarted()`; service keeps latch, install/replace, teardown. | Flow unit-tested and Kover-covered (the service class is Kover-excluded today); service file delisted. |
| S7 | Fix stale module docs; integrated proof against S0. | CI + JCEF e2e green on the final revision; follow-up report with before/after. |

## Decision for the owner

S1 changes CI policy: a new file over 300 lines fails instead of warning. The 500-line hard limit and all other gates are unchanged. If this is not wanted, drop S1 and compare warning paths by hand in each PR; nothing else depends on it.

## Not doing

- `Grants.revoke` split: exported API change for a low nit with no production caller.
- `PlanRunner` `this.st!` guards: unreachable on the only production path (`drivePlan` loads state first). If a missing-plan case is shown, define it at `drivePlan`'s initial state read.
- README purpose-line sweep: all 19 module READMEs already have one. Only stale content is fixed (S7).
- Kotlin function-size gate (the 78-line `ensureStarted` was caught by audit, not by a gate): needs a new tool dependency; revisit separately.
- `ShellScanner` dispatch table; any protocol, dependency or threshold change.

## Sequence

S0 → S1 → {S2, S3, S4, S5 in any order, one PR per boundary; S5 first if capacity is limited} → S6 (after S5) → S7.

## Risks

| Risk | Mitigation |
|---|---|
| S5 changes concurrency behavior in the host | Separate PR, deterministic cross-thread tests, JCEF e2e run before S7 closes |
| S2/S3 touch the hottest files | Moves only, no logic edits; focused behavior tests listed per step; `check:cycles` per PR |
| Splits regress (again) | S1 ratchet |
| Estimated post-split sizes are wrong | Sizes in the spec are estimates, not gates; a file may stay listed with a recorded rationale |
