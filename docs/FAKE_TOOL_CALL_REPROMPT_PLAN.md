# Fake-tool-call re-prompt plan

Handle the case where a tool-capable-ish model emits a **tool call as plain text** (a
mangled `[RunCommand {…}]` block in the reply content, no `tool_calls` on the wire) and
then stops. Today the native loop reads "stop, zero calls" as a normal completion, so the
run finishes `done` with no tool ever executed and no error anywhere.

Status: plan, not built.

## Incident (verified, 2026-12-04)

- Debug log `…/PyCharm2026.3/stewart/debug_logs/96d231dc/2026-12-04.log`, run-5
  ("run the tests again"): single model request, `finish_reason: "stop"` after 140
  tokens (91 reasoning + 49 content). The content was
  `\n\n[RunCommand {\command"export PATH=… && pnpm -r test 2>&1 | tail -60"]` —
  a fake tool call with a typo (`\command`), no `tool_calls`.
- `nativeLoop.ts:42-44`: no calls → `finished {reason: "stop"}` → session
  `run.finished status: done`, zero `tool.request` events. The run was
  command-less, so the check passed trivially and no error surfaced anywhere
  (a contract *with* commands would have failed the check and escalated —
  `taskVerify.ts:30-48`). The user saw a garbled pseudo-tool-call and no result.
- Same shape as last night's failed handovers: the model (AIF `qwen3-8-27b` via
  vLLM) is weak at structured output — first-token timeouts and 500s in the same
  window — and this is a third failure mode: it *pretends* the tool call in prose.

## Interrogation findings (applied)

Interrogated 2026-12-04; fixes folded in below:

- **B1 — detector spec too vague.** The incident text is `\n\n[RunCommand {\command…` —
  there is a leading `[` and *no* word boundary before the name, and the incident's
  own test fixture would fail the original spec. Revised detector: match a known
  name (or alias) case-insensitively, optionally preceded by `[`, `"`, `'` or
  backslash, followed by an optional run of quote/backslash/whitespace chars, then
  `{` or `(`. (Plan §1 below restated.)
- **B2 — diag leak in passwords mode.** `nativeModel.ts:141` buffers streamed
  deltas when `passwordsOn(turn)`, but a `diag` with raw reply text in `detail`
  would bypass that and hit the host log via `taskEvents.ts:77-80`. Revised:
  `detail` carries only the tool name that matched and the content length, never
  reply text.
- **M1 — alias sourcing was misdescribed.** `TOOL_ALIASES` is **not** exported
  from `@stewart/tools` (`tools/api.ts`); it is defined in `tools/aliases.ts`
  (citation corrected in round 2) and consumed by
  `ToolRegistry.candidate` (`tools/types.ts:236-244`); `loopGuard.ts` never
  resolves names. Revised: re-export `TOOL_ALIASES` from `@stewart/tools`
  (add to its `api.ts`) and consume it in `fakeCall.ts`.
- **M2 — "no error anywhere" overstated.** A run contract *with* commands would
  have failed the check (`taskVerify.ts:30-48`) and escalated; the silence was
  specific to the command-less contract. Narrative corrected.
- **M3 — cap semantics inconsistent.** Restated: the counter allows re-prompts for
  fake calls #1 and #2; the **3rd** fake call (retries exhausted) ends the run
  `error`. Tests pin this count.
- **M4 — nudge wording.** Prefix the nudge `[Stewart]`, matching `nativeBudget.ts:18,21`
  and `nativeLoop.ts:87`.
- **M5 — test precondition.** The fake-channel harness (`nativeLoop.test.ts:12-20`)
  replays `turns[min(i++, last)]`; the scripted turn array must be long enough for
  the re-prompt turn, and the exhausted variant uses three fake replies.
- **M6 — "engines tests only" was an unverified claim.** `session` and `setup` also
  drive `nativeLoop.run`; verification stays `pnpm -r test` with the reason stated.
- **New gaps adopted.** Detector name set = the **merged** registry
  (`turn.tools` after `hostTools` merge at `nativeLoop.ts:19`, so `delegate` etc.
  are covered). A truncated fake call (`done.truncated`, content non-empty) also
  hits the detector and re-prompts — accepted, recorded here as a decision.
  Missed fakes stay visible only via the debug log (same as today); false positives
  cost one bounded extra model request (cap 2). `fakeRetries` is per `run()` call,
  i.e. per attempt — Q1 stays open.

## Interrogation round 2 (applied)

Second interrogation pass (2026-12-04) verified the round-1 findings against code
and found four more issues, fixed below:

- **G1 — "post-screening" claim was false.** `out.content` at
  `nativeLoop.ts:42` is the **raw model text**; `screenNewCalls`
  (`nativeModel.ts:196-203`) only filters `out.calls` and never re-screens
  content. Under `passwordsOn` the user sees `safeText` output
  (`nativeModel.ts:94-98`, `113-114`) but `out.content` stays raw. Decision:
  the detector deliberately runs on **raw** `out.content` (that is what the
  model wrote; the redaction placeholder would hide a fake call). Known,
  accepted consequence: a fake call inside password-redacted content is not
  detected (same exposure as a real call — the screening layer already blocks
  it). Documented, not papered over.
- **G2 — the re-prompt pseudocode had a control-flow bug.** With only an
  `if (fake && retries < 2)` branch, the 3rd fake call (retries = 2) falls
  through to `else → finished {reason: "stop"}` — the original silent-`done`
  bug returns. Corrected to three explicit branches (see §2).
- **G3 — the incident's fixture name `RunCommand` is not in any name set.**
  The registry has `RunTerminal`, `TOOL_ALIASES` (`tools/aliases.ts:36-50`) has
  only `Bash/Read/Write/Edit/Glob/Grep` — the model **hallucinated** the tool
  name itself, so a pure registry+aliases detector misses the very incident it
  is built for. Fix: a small `KNOWN_MISNAMES` list in `fakeCall.ts`, seeded
  with `RunCommand` (observed 2026-12-04) — documented as a growing list, not
  a guarantee. Honest limitation (stated in the plan): **novel** hallucinated
  names are undetectable by a closed-set detector; that is a model-quality
  problem for the qualification/escalation layer, out of scope here.
- **M1 — wrong citation survived round 1.** `TOOL_ALIASES` lives at
  `modules/tools/src/aliases.ts:36-50` (imported into `types.ts:5`), not
  `tools/types.ts:36-50`. All body references corrected.
- **New false-positive test.** "I will call ReadFile({path: 'x'}) next" is a
  legitimate short prose answer that the detector matches (name + `(`). The
  round-1 negative ("use Read( to …") is the same shape. Added as an explicit
  test; the accepted resolution is that this shape is *indistinguishable* from
  a fake call, so the detector does match it and the re-prompt is the recovery
  — the model then answers in plain text and the run finishes correctly. Cost
  of a false positive = one extra model request, capped at 2 per attempt.
  Recorded as an accepted trade-off, with the test asserting that behaviour
  (re-prompt happens, then a plain answer ends the run `stop`).

## Design

### 1. Detector — `engines/src/fakeCall.ts` (new, small)

```ts
/** True when reply text looks like a tool call the model meant to emit as a real call. */
export function looksLikeFakeCall(content: string, toolNames: string[]): boolean
```

- `toolNames` = the **merged** `turn.tools` names (after the `hostTools` merge at
  `nativeLoop.ts:19`, so `delegate`, `load_skill`, `health_batches` are covered)
  **plus** the foreign aliases (`Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`)
  **plus** `KNOWN_MISNAMES` (G3).
  Aliases are `TOOL_ALIASES`, defined at `modules/tools/src/aliases.ts:36-50`
  (imported into `types.ts:5`) — currently **not** re-exported; add it to
  `modules/tools/src/api.ts` and import it here.
- `KNOWN_MISNAMES`: a small growing list of hallucinated names the model has
  used instead of a real tool name, seeded with `RunCommand` (observed 2026-12-04 —
  the model invented this name; the real tool is `RunTerminal`, and the incident's
  exact text is the primary unit-test fixture). Limitation, stated plainly: a
  **novel** hallucinated name is undetectable by any closed-set detector; that is
  a model-quality problem for the qualification/escalation layer, out of scope.
- Detector input is `out.content` — the **raw model text** (G1): `screenNewCalls`
  never re-screens content, and under `passwordsOn` the user sees the
  `safeText` placeholder while `out.content` stays raw. Deliberate: the detector
  must see what the model wrote. Accepted consequence: a fake call inside
  password-redacted content is not detected (a real call there is blocked by
  screening, so exposure is no worse).
- Detection (case-insensitive; conservative, first rule AND second rule):
  1. A tool/alias name appears, optionally preceded by `[`, `"`, `'` or `\`,
     followed by an optional run of quote/backslash/whitespace characters, then
     `{` or `(`. (The incident text `\n\n[RunCommand {\command…` has a leading
     `[` and a stray quote between name and bracket — the spec must match that
     exact string; it is a unit-test fixture.)
  2. The content is short (≤ 2000 chars) — a long prose answer that merely
     mentions `Bash {…}` is not a fake call.
- One anchored pattern per known name, built once per call; closed name set per
  run, so this cannot blow up.
- A truncated fake call (`done.truncated` with non-empty content) also matches
  and re-prompts — accepted by decision (recorded above), not an accident.
- Deliberately **not** trying to parse the fake call's arguments and re-issue it:
  the args are often truncated/invalid (the incident's were), and silently
  re-issuing a half-formed `Bash` command would run something the model never
  fully stated.

### 2. Re-prompt — `engines/src/nativeLoop.ts` `run()`

At the `if (!out.calls.length)` site (line 42), before accepting `stop`:

- Track `fakeRetries` (per `run()` call, i.e. per attempt; cap: re-prompts on fake
  calls #1 and #2). **Three explicit branches** (G2 — two branches would let the
  3rd fake call fall through to a silent `stop`):
  1. `fake && fakeRetries < 2` → re-prompt and continue:
  - yield `{kind: "diag", tag: "fake_tool_call", detail: "<name> <len>"}` — the
    matched tool name and content length **only**. No reply text in `detail`:
    `diag` detail reaches the host log unredacted (`taskEvents.ts:77-80`) and
    would bypass the passwords-screening buffer (`nativeModel.ts:141`).
  - push a fixed user message to `turn.transcript`:
    `"[Stewart] Your last reply contained a tool call written as plain text — nothing was executed. Either emit a proper tool call, or give your final answer directly."`
    (`[Stewart]` prefix matches `nativeBudget.ts:18,21`, `nativeLoop.ts:87`;
    the wording is transcript-safe and engine-agnostic: which form a "proper
    tool call" takes is defined by the run's system prompt, so the nudge need not
    name any wire format.)
  - continue the loop (the next `modelTurn` is a normal request; the turn counter
    `n` advances, so `maxTurns` still bounds total turns).
  2. `fake && fakeRetries >= 2` (the **3rd** fake call, retries exhausted) →
     `finished {reason: "error", error: "model emitted a tool call as text 3 times; not executed"}`
     — the session's normal failure/escalation path takes over instead of a silent
     `done`. (`turnState.ts:20` accepts `"error"`; `taskRun.ts:90,189-191` routes
     it like `loop_guard`/`error`, escalation chain then applies.)
  3. otherwise (no fake call) → current behaviour — `finished {reason: "stop"}`.

Placement detail: the detector check goes in `nativeLoop.ts` only (the `run`
generator); `nativeModel.ts` stays unaware. `runFunction` (the schema-only path)
already parses-and-rejects non-JSON replies, so it is untouched.

### 3. What is explicitly out of scope

- Session-level "empty run" detection (a `done` with zero tool calls and a task
  that expected work). The re-prompt fixes the known failure mode at the layer
  that sees the raw reply; a session-side heuristic would double-fire on
  legitimate one-turn answers. Revisit only if incidents recur.
- Re-issuing parsed fake-call arguments (see detector rationale).
- Changing qualification: a model that fakes tool calls *can still pass* the
  agent conformance suite (it may also pass by other means). A dedicated
  "does it emit real `tool_calls`" conformance check is a separate plan.

## Files

- `modules/engines/src/fakeCall.ts` — new detector (~40 lines), including
  `KNOWN_MISNAMES` (seeded with `RunCommand`).
- `modules/engines/src/nativeLoop.ts` — three-branch re-prompt logic in `run()`
  (~15 lines, G2).
- `modules/tools/src/api.ts` — re-export `TOOL_ALIASES` (defined in
  `tools/aliases.ts:36-50`, not currently re-exported).
- `modules/engines/test/fakeCall.test.ts` — new: detector unit tests (hits:
  the incident's exact text `"[RunCommand {\command…]"` via `KNOWN_MISNAMES`,
  a registry name, an alias name, `(` variant; negatives: >2000-char, plain
  prose without a bracket after the name; and the accepted **false-positive**
  fixture "I will call ReadFile({path: 'x'}) next" — indistinguishable from a
  fake call, detector matches, asserted as a hit) + `nativeLoop` integration
  tests with the scripted fake channel (`nativeLoop.test.ts:12-20`
  `fakeChannel` replays `turns[min(i++, last)]`, so the turn array must be long
  enough for the re-prompt turn): (a) turn 1 = fake call text + `done`, turn 2 =
  `done` with real content → assert exactly one `[Stewart]` re-prompt user
  message in the transcript, run finishes `stop`, no calls executed;
  (b) exhausted variant — three fake replies → assert the run finishes
  `error` with the "3 times" message and no 4th model request.
- `docs/ai_docs/ARCHITECTURE_NOW.md` — native-loop paragraph: one sentence on the
  fake-call re-prompt (same commit, per repo rule).

## Verification

- `cd modules/engines && ./node_modules/.bin/vitest run` (module tests).
- `./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` (typecheck).
- `pnpm -r test` green. Not "engines only": `session` and `setup` also drive
  `nativeLoop.run` (`taskRun.ts:79`; qualification suite) — run the full suite
  because the change alters when a run finishes and adds a transcript user
  message, which both consumers see.

## Open questions

- Q1: cap of 2 re-prompts per attempt — right, or per-consecutive-turn (a fake
  call after a successful turn gets a fresh budget)? Note the counter is
  implicitly per-attempt already: `run()` is called per attempt/repair/retry
  (`taskRun.ts:71,162`), so each gets its own cap-2.
- Q2: should the re-prompt nudge also fire on `finish_reason: "length"` truncation
  of a fake call (currently truncation retries only happen when *nothing* was
  produced)? Decided in this plan: yes, it fires (detector is text-based);
  recorded as accepted behaviour, not a follow-up.
- Q3: `diag` tag `fake_tool_call` — add to the webview activity-row rendering, or
  log-only for now? (Lean: log-only first, matching `reasoning_overrun`/`retry`/
  `exploration_nudge` — `ARCHITECTURE_NOW.md` §3j.)
