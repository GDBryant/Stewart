# Build spec: fake-tool-call re-prompt

Build spec for `docs/FAKE_TOOL_CALL_REPROMPT_PLAN.md` (interrogation rounds 1–2
applied). This is the implementation contract: exact signatures, control flow,
strings, fixtures, and test assertions. Deviations must be recorded here first.

Status: spec, not built.

## Scope (unchanged)

One failure mode: the native loop's model reply is plain text that looks like a
tool call, with **no** `tool_calls` on the wire. Fix = detect + re-prompt (≤ 2
times) + fail loudly on the 3rd. `runFunction`, `claude-code`, session, and
qualification are untouched.

## M1 — re-export `TOOL_ALIASES` from `@stewart/tools`

File: `modules/tools/src/api.ts`

- Add to the existing `./aliases.js` export line (create it — api.ts currently
  has no aliases import):
  `export { TOOL_ALIASES, type ToolAlias } from "./aliases.js";`
- No other change. `TOOL_ALIASES` is `Record<string, ToolAlias>` defined at
  `modules/tools/src/aliases.ts:36-50` (keys `Bash, Read, Write, Edit, Glob,
  Grep`); `ToolAlias` is at `aliases.ts:3-6` (imports only `@stewart/kernel`,
  so no circular-import risk).
- Constraint check: `check:layers` unaffected (new named export from the module's
  single `.` export — the allowed pattern; no new dependency edge).
- Surface assertion: add to `modules/tools/test/edgeCases.test.ts` (the only
  tools test that exercises the public surface — `validateArgs`,
  `ToolRegistry`, `outcomeMessage`; import from `../src/api.js` as it already
  does): `expect(Object.keys(TOOL_ALIASES)).toEqual(["Bash","Read","Write","Edit","Glob","Grep"])`.
  Do not create a new tools test file.

**Build note (B2):** consumers resolve `@stewart/tools` through its package
`exports` to `./dist/api.js` (`modules/tools/package.json:6-9`) — vitest does
NOT resolve to source. The M1 check below therefore runs a **full composite
build** of tools, not just `--noEmit`, or M2's import of `TOOL_ALIASES` will
resolve to stale dist.

## M2 — detector `modules/engines/src/fakeCall.ts` (new)

```ts
import { TOOL_ALIASES } from "@stewart/tools";

/** Hallucinated tool names observed in the wild (models inventing names).
 *  A growing list, not a guarantee; see plan G3. */
const KNOWN_MISNAMES = ["RunCommand"];

export const MAX_FAKE_CALL_CHARS = 2000;

export type FakeCallHit = { name: string; matched: string } | undefined;

/**
 * True when reply text looks like a tool call the model meant to emit as a real
 * call: a known name (registry name, alias, or known misname) followed, with at
 * most quote/backslash/whitespace in between, by `{` or `(`, in short content.
 * Case-insensitive. Returns the hit (matched name + the matched substring for
 * tests/diags) or undefined.
 */
export function findFakeCall(content: string, toolNames: string[]): FakeCallHit;
```

Exact semantics (the unit tests below are the contract):

1. `content.length > MAX_FAKE_CALL_CHARS` → `undefined` (checked first, so long
   prose is never scanned).
2. Name set = `new Set([...toolNames, ...Object.keys(TOOL_ALIASES), ...KNOWN_MISNAMES])`.
   Matching is **case-insensitive**; the returned `name` is the canonical set
   member (not the content's casing).
3. For each name, build one regex with `new RegExp(...)` (string construction,
   not a literal — names are dynamic), flag `"i"`. The **regex source** is:
   `(?<![A-Za-z0-9_])` + escapedName + `["'\\\s]{0,4}` + `[{(]` — i.e. an
   optional run of up to 4 of {double-quote, single-quote, backslash,
   whitespace} between name and bracket. In a double-quoted JS string literal
   that class is written `"[\"'\\\\\\s]{0,4}"`. Pin the escaping with one unit
   test: a backslash between name and bracket still matches
   (`"ReadFile\\{\"a\":1}"` → hit) — this catches the classic
   under-/over-escaped class.
   - Longest name first (so `RunTerminal` is tested before any shorter name that
     is its prefix) — iteration order only affects *which* name's regex is
     tried first when several could match at the same position.
   - Leading lookbehind: the name must not be preceded by a word character
     (`RunCommandX {` is not a hit). A preceding `[`, `"`, `'`, `(`, `=`,
     whitespace, or string start is allowed — the incident text
     `\n\n[RunCommand {\command…` starts the name right after `[`.
   - The gap is **at most 4** quote/backslash/whitespace chars (incident:
     `RunCommand {` = one space). 5+ such chars → no match (a prose gap is not
     a call) — this is what fixture 8 pins.
   - `{` or `(` immediately after that gap.
4. **Earliest position wins.** Collect the first (earliest `index`) match across
   all names; on a tie, the longest-name match wins; return
   `{ name, matched: <the regex match> }`. (Deterministic regardless of name
   iteration order; the diag's `name` field follows this.)
5. No match → `undefined`.
6. Empty content → `undefined` (no crash, no match).

Implementation notes:
- Escape regex-special chars in names (none today, but host tools could have
  them — `name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")`).
- Lookbehind `(?<![A-Za-z0-9_])` is supported in all Node 20+ targets used here
  (engines run on Node ≥ 20 per sidecar bundling). If typecheck complains under
  the project's `lib` setting, use an explicit `content[i-1]` character check in
  a manual scan instead — decide at build time by typecheck, record the choice.
- Pure function, no I/O, no imports beyond `@stewart/tools`. ~40–50 lines.

## M3 — re-prompt branch in `modules/engines/src/nativeLoop.ts` `run()`

Replace lines 42–45:

```ts
    if (!out.calls.length) {
      yield { kind: "finished", reason: "stop" };
      return;
    }
```

with three explicit branches (G2 — do **not** collapse to two):

```ts
    if (!out.calls.length) {
      const hit = findFakeCall(out.content, fakeNames(turn.tools));
      if (hit) {
        if (fakeRetries < 2) {
          fakeRetries++;
          yield { kind: "diag", tag: "fake_tool_call", detail: `${hit.name} ${out.content.length}` };
          turn.transcript.push({ role: "user", content: FAKE_CALL_NUDGE });
          continue; // n advances; maxTurns still bounds
        }
        yield { kind: "finished", reason: "error", error: "model emitted a tool call as text 3 times; not executed" };
        return;
      }
      yield { kind: "finished", reason: "stop" };
      return;
    }
```

Supporting pieces:

- `let fakeRetries = 0;` declared next to `let measured` (line 25). Per-`run()`
  call ⇒ per attempt (`taskRun.ts:71,162` each call `run()` fresh).
- `FAKE_CALL_NUDGE` (module-level const, exact string):
  `"[Stewart] Your last reply contained a tool call written as plain text — nothing was executed. Either emit a proper tool call, or give your final answer directly."`
- `fakeNames` is a **local** helper in nativeLoop.ts (one line:
  `(reg: ToolRegistry) => reg.specs.map((s) => s.name)`); the name set for the
  detector (aliases + misnames) stays inside fakeCall.ts. Decision, not a
  choice. It returns the **merged** registry's names — `run()` line 19 already
  merges `hostTools` into `turn.tools`, so `delegate`/`load_skill`/
  `health_batches` are included. Pass the merged `turn.tools`, never `raw.tools`.
- `detail` carries name + length only: never reply text — `diag` detail is
  unredacted in the host log (`taskEvents.ts:77-80`) and bypasses the
  passwords buffer (`nativeModel.ts:141`).
- Import: `import { findFakeCall } from "./fakeCall.js";`
- Detector input correctness on this path (precise restatement of plan G1):
  `out.content` at this site is `screened.content` (`nativeModel.ts:201`), but
  `screenNewCalls` (`nativeModel.ts:205-222`) appends `OMITTED_CALL_NOTE` to
  content only when `passwordsOn(turn)` **and** at least one call was blocked
  (`omitted > 0`). On the zero-calls branch `omitted` is always 0, so
  `out.content` here is byte-identical to the raw model text. That is exactly
  what the detector must see; under `passwordsOn` the *streamed* text the user
  saw is the `safeText` placeholder, but the transcript/detector text is raw.
- The nudge is a plain user message: `forNative` (nativeModel.ts via
  `nativeMessages.ts`) passes user messages through unmodified, and `stepSaver`
  persists it on the next coalesced save — both verified, no extra work.

## M4 — tests `modules/engines/test/fakeCall.test.ts` (new)

Unit tests (pure, no channel):

| # | content | toolNames | expect |
|---|---------|-----------|--------|
| 1 | `"\n\n[RunCommand {\"command\":\"pnpm -r test\"}]"` | `[]` | hit, `name: "RunCommand"` (via KNOWN_MISNAMES — the incident's exact shape) |
| 2 | `"I will run Bash {\"command\":\"ls\"} now"` | `["RunTerminal"]` | hit, `name: "Bash"` (alias) |
| 3 | `"Call ReadFile({\"path\":\"a\"}) to check"` | `["ReadFile"]` | hit, `name: "ReadFile"` (registry name, `(` variant) |
| 4 | `"use readfile (" + "x".repeat(2001) + ")"` | `["ReadFile"]` | `undefined` (> 2000 chars) |
| 5 | `"Just mention RunTerminal someday, no bracket here."` | `["RunTerminal"]` | `undefined` (no bracket) |
| 6 | `"prefix RunCommandX {\"a\":1}"` | `[]` | `undefined` (lookbehind: name is a prefix of a longer word) |
| 7 | `"I will call ReadFile({path: 'x'}) next"` | `["ReadFile"]` | **hit** — the accepted indistinguishable false positive (plan round 2); document in a comment |
| 8 | `"readfile     {x}"` (FIVE spaces before `{`) | `["ReadFile"]` | `undefined` (gap > 4 chars). Note: 3 spaces WOULD be a hit under `{0,4}` — the gap rule is pinned by this fixture's exact spacing, do not "clean up" the spacing |
| 9 | `""` | `["ReadFile"]` | `undefined` (empty, no crash) |
| 10 | `"ReadFile\\{\"a\":1}"` (one backslash between name and `{`) | `["ReadFile"]` | hit (pins the gap-class escaping: backslash is in `["'\\\s]`) |

Integration tests (same file, reuse the `fakeChannel`/`turn()` pattern from
`nativeLoop.test.ts:12-24,65-81` — copy the two helpers into this file; they are
not exported, and a shared harness file is out of scope):

- **I1 re-prompt then stop.**
  `fakeChannel([ [text(fake), done], [text("All good, tests passed."), done] ])`
  where `fake = "[RunCommand {\"command\":\"pnpm -r test\"}]"`. `maxTurns: 5`.
  Assert:
  - events include exactly one `diag` with `tag: "fake_tool_call"` and
    `detail: "RunCommand " + fake.length`;
  - `t.transcript` roles = `["user","assistant","user","assistant"]`, and
    `t.transcript[2]` content === `FAKE_CALL_NUDGE` (import the const or
    assert the `[Stewart]` prefix + "nothing was executed");
  - `last(evs)` = `{ kind: "finished", reason: "stop" }`;
  - zero `tool.request` events (nothing executed).
- **I2 exhaustion → error.**
  `fakeChannel([ [text(fake), done] ])` — single scripted turn, the harness
  repeats it (`turns[min(i++, last)]`). `maxTurns: 10`.
  Assert:
  - exactly 2 `diag` `fake_tool_call` events and 2 nudge user messages in the
    transcript;
  - `last(evs)` = `{ kind: "finished", reason: "error", error: "model emitted a tool call as text 3 times; not executed" }`;
  - the model was requested exactly 3 times (assert via `onReq` callback
    counter on `fakeChannel`).
- **I3 not a fake call → plain stop (regression guard).**
  `fakeChannel([ [text("The tests all pass. Nothing to do."), done] ])`,
  `maxTurns: 5`. Assert: `last` = `finished stop`, no `diag`, transcript roles
  `["user","assistant"]`.

Regression check (no new code): existing `nativeLoop.test.ts:91-97`
("streams a text-only reply") uses content `"hi"` — must remain green, proving
no false positive on ordinary prose.

## M5 — `docs/ai_docs/ARCHITECTURE_NOW.md` (same commit, repo rule)

In the native-loop paragraph (§3b, the `native-loop` bullet, after the
loop-guard sentence), append one sentence:

"A reply with no tool calls whose text looks like a mis-emitted tool call
(`engines/fakeCall.ts`: a known tool/alias name followed by `{` or `(` in
short content) re-prompts once per fake reply (max 2, a `[Stewart]` user note
says nothing was executed) and then finishes `error` — so a model that fakes
the call in prose (e.g. `[RunCommand {…}]`, observed on AIF qwen3-8-27b) cannot
end the run as a silent `done`."

`check:docs` validates version + module table; this sentence touches neither,
but run it anyway.

## Build order & per-milestone checks

1. **M1** (tools export). Check — full composite build, **not** `--noEmit`
   (B2: consumers import tools through `dist/`):
   `cd modules/tools && ./node_modules/.bin/tsc -p tsconfig.json && ./node_modules/.bin/vitest run`
2. **M2** (detector + unit tests). Check:
   `cd modules/engines && ./node_modules/.bin/vitest run fakeCall`
3. **M3** (loop branch + integration tests). Check:
   `cd modules/engines && ./node_modules/.bin/vitest run && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit`
4. **M5** (docs). Check: `pnpm check:docs` (with nvm bin on PATH:
   `export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"`).
5. **Full gate.** Check: `pnpm -r test && pnpm check:layers && pnpm check:boundaries`
   (`check:cycles`/`check:tsrefs` unaffected — no new edges beyond the
   engines→tools alias import which already exists; run them in CI).

## Explicit non-goals (from plan §3, restated for the builder)

- No parsing/re-issuing of the fake call's arguments.
- No session-level "empty run" detection.
- No qualification/conformance changes.
- No webview rendering for `diag` tag `fake_tool_call` (log-only; Q3).
- No new engine event kinds — reuse `diag` and `finished`.

## Risks the builder must not "fix silently"

- The detector matching a legitimate prose answer (fixture #7) is **by design**;
  do not tighten the regex to make it a negative — that would re-break fixture #1's
  family.
- The detector input is `out.content` (see M3's correctness note: byte-identical
  to raw model text on the zero-calls path); do not switch it to the
  streamed/`safeText` text the user saw.
- The `finished error` string is a contract (I2 asserts it verbatim); change the
  spec before changing it.
