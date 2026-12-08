# Fix: stuck "Plan" card after a completed plan (failed-milestone ghost)

Status: P2 partial in progress (investigated 2026-12-08, live repro in session `smxed6sqw-s5a8`, ASD-8 build).
P2 landed as the `onMilestoneSet` drop fix + the `run.finished` safety net (`settlePlanIfFinished` in
`runFinished.ts`); the `plan.completed`/`plan.failed` handlers still await P1's protocol events.
Scope: webview (`packages/webview`) + session plan driver (`modules/session`) + protocol (`packages/protocol`)
Docs rule: update `docs/ai_docs/ARCHITECTURE_NOW.md` in the same commit (protocol + host wiring change).

## Bug

After a multi-milestone plan completes, the Plan card remains at the bottom of the chat showing a stale
milestone status (e.g. `M2: failed`) even though the plan is finished. It survives session reloads.

## Root cause (verified)

The plan file is the single source of truth (`modules/session/src/plan.ts`, `renderPlan`/`parsePlan`);
the webview keeps only a live view of it. Three defects stack:

1. **`paused` is re-loaded as an active plan.**
   When the turn that ran `plan_write` ends during an *active* plan, `finish` pauses it
   (`modules/session/src/session.ts:139-149`) and `PlanRunner.pause()` (plan.ts:94-100) persists
   `status: paused` to `.stewart/plans/<sessionId>.md`. On the next load, `planFor` (plan.ts:204-207,
   summary at plan.ts:72-75) reports `paused`, and the webview maps
   `active: status === "active" || status === "paused"` (`packages/webview/src/stateReplies.ts:193`), so the
   **live** `PlanCard` is mounted at the bottom (`ChatView.tsx:24`) with every milestone in its stored
   status — including a `failed` chip from a transient milestone failure.

2. **Completion clears only via "last milestone done", and a late failure is dropped.**
   `onMilestoneSet` (`packages/webview/src/stateHandlers.ts:142-149`) clears `state.plan` (moving the card
   into the transcript as a finished item) only when the *last* non-done milestone flips to `done`.
   `onMilestoneStarted` (stateHandlers.ts:134-140) **discards the previous card** (`milestones: next`), so
   a second run's events land in a *different* live card than the first run's finished card. When the last
   milestone (M5) completes first, the card is archived and `state.plan` becomes `undefined`; the
   afterwards-arriving `milestone.failed` (M2) then hits the `if (!plan) return;` at stateHandlers.ts:144
   and is **silently dropped** — the failure is invisible in the live UI while the persisted plan file still
   says `paused`/`failed`. Every reload re-mounts the stuck card from the file (defect 1).

3. **No reconciliation event.** The run that resumed the plan emits `run.finished` with
   `status: "done"` after the milestones finished (session.ts:139-159), but `onRunFinished`
   (stateHandlers.ts:80 → `runFinished.ts`) never touches `state.plan`. The UI has no signal that the
   persisted plan has settled to `done`.

## Fix (design)

### P1 — Emit a plan-settled event (core, `modules/session` + `packages/protocol`)
- `drivePlan` (`modules/session/src/planDrive.ts:60-88`): after the loop exits (all milestones done), emit a
  new RunEvent:
  `z.object({ kind: z.literal("plan.completed"), ...base })` in `packages/protocol` (add to the RunEvent
  union next to `milestone.*` / `plan.approved`).
- `PlanRunner.markFailed` (plan.ts:158-164): when a failure leaves no current milestone (i.e. the last one
  failed), also emit `{ kind: "plan.failed", runId, roleId, reason }` so the UI can settle a card that
  finishes on a failure.
- Emitting `run.finished` already happens for both outcomes; keep it.

### P2 — Webview: settle the live card on plan-settled events
`packages/webview/src/stateHandlers.ts`:
- Add handlers:
  - `"plan.completed"`: if `state.plan` exists, build the final `PlanState` (all milestones `done`), and
    replace/append the *last* `planCardItem` in `items` with it (the transcript card is the archive), then
    `patch({ plan: undefined })`. If no live card exists, append a finished `planCardItem` and
    `patch({ plan: undefined })`.
  - `"plan.failed"`: same, with the failed milestone(s) kept in `failed` status and `active: false`.
- Fix `onMilestoneSet` (stateHandlers.ts:142-149) to tolerate a missing live card when a terminal milestone
  event arrives: when `state.plan` is `undefined` and the event is `milestone.done`/`failed`, update the
  most recent `planCardItem` in `items` instead of dropping (defect 2). Keep the existing "last done →
  archive" behavior for the normal path.
- `onRunFinished` (`runFinished.ts`): as a safety net, when `ev.status === "done"` and `state.plan?.active`,
  clear `state.plan` into a finished card (covers older core versions that predate the new events).
  This must not clear a genuinely active (resumable) plan mid-run — it only fires at run end.

### P3 — Reload semantics: distinguish "resumable" from "settled"
`packages/webview/src/stateReplies.ts:190-206` (`onHistoryMessages`):
- Keep `active = status === "active" || status === "paused"` **only when** at least one milestone is not
  `done`/`failed` (i.e. the plan is genuinely resumable).
- When every milestone is terminal (`done`/`failed`), load the plan as a **transcript card only**
  (`planCardItem` appended to `items`, `state.plan = undefined`) — the card shows its real final statuses
  (with Revert buttons for `done` milestones) and does not sit at the bottom with a Resume button.
- `state.plan.active` keeps meaning "resumable"; `PlanCard`'s Resume button (`ChatView.tsx:104-106`) is
  already gated on `plan.active`, so a settled card will not offer resume.
- `resume` (session.ts:210-218) already refuses when `status === "done"`; extend it to also refuse when all
  milestones are terminal but status is stale-`paused` (defense in depth; returns
  `{ ok: false, reason: "plan already settled" }`).

### P4 — Migration of the stuck state
No data migration needed: the plan file already holds the true per-milestone statuses. The fix is purely in
how the webview interprets `paused` + all-terminal milestones (P3) and in live event handling (P1/P2).
Optionally, `PlanRunner.load` (plan.ts:54-66) can normalize: if `status === "paused"` and no milestone is
`pending`/`running`/`failed`, rewrite `status` to `"done"` (or `"abandoned"` if any `failed`) on next save —
makes the file self-consistent for future readers.

## Tests

- `modules/session/test/plan.test.ts` (exists): assert `drivePlan` emits `plan.completed` when the last
  milestone passes, and `plan.failed` when the last milestone fails; assert `markFailed` sets status
  `paused` (unchanged) but the event is emitted.
- `packages/webview/test/` (add `stateHandlers.plan.test.ts` or extend existing): feed
  `plan.approved` → `milestone.started` → `milestone.done`… → `plan.completed` and assert the final state
  has `plan: undefined` and a single `planCardItem` with all milestones `done`; feed a trailing
  `milestone.failed` after the last `done` and assert the card still shows M2 `failed` and `plan` is
  cleared; feed `plan.failed` and assert a settled failed card.
- Reload test: a `history.messages` payload with `plan.status: "paused"` and all-terminal milestones must
  produce a transcript card, not a live card (P3).
- Regression: the live repro sequence — M1 done, M2 failed, M3..M5 done in a resumed run, then a late M2
  `milestone.failed` — must end with exactly one settled card and `state.plan === undefined`.

## Acceptance

- After a plan completes (all milestones done), the Plan card is removed from the bottom of the chat
  (archived as a transcript item); no Resume button remains.
- A plan whose last milestone fails shows a settled card with the failed milestone, no Resume button, and
  the card does not re-appear after reloading the session.
- A genuinely resumable plan (pending milestones + `paused`/`active`) still shows the live card with
  Resume, exactly as today.
- `milestone.failed` events are never silently dropped: they always land in either the live card or the
  archived transcript card.
- `pnpm check:docs` passes with `ARCHITECTURE_NOW.md` updated in the same commit (protocol + host wiring).

## Milestones

| # | Scope | Check |
|---|-------|-------|
| P1 | protocol event + core emissions in `drivePlan`/`markFailed` | `./node_modules/.bin/vitest run test/plan.test.ts` (modules/session) + `pnpm -r typecheck` |
| P2 | webview settle handlers (`plan.completed`/`plan.failed`), `onMilestoneSet` drop fix, `run.finished` safety net | `./node_modules/.bin/vitest run` (packages/webview) |
| P3 | reload interpretation (P3) + `resume` refusal for all-terminal stale-`paused` | `./node_modules/.bin/vitest run` (packages/webview + modules/session) |
| P4 | optional load-time status normalization + full suite + `check:docs` + `ARCHITECTURE_NOW.md` update | `pnpm -r test` + `pnpm check:docs` |
