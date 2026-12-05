# Citation path policy plan

**Status:** implemented (2026-12-05; built from two 2026-12-05 health-run investigations, see §1).
Extends the "refined fix" for the `cites` check false positives with a path policy for
citations that resolve outside the project.

## 1. Evidence

Two failing auditor batches from the 2026-12-05 health run, both failed by the `cites`
acceptance check (`modules/tasks/src/checks.ts:95` `citeEvidence`), not by audit quality:

- **task-44** (`packages/evals/src/swebench/report.ts` batch): the JSON report was valid and
  cited all 8 scope files with full paths. Five tokens failed: `protocol/index.ts` ×4,
  `test/protocol.test.ts`, `test/debugSink.test.ts` (short-forms of files cited in full in the
  same reply), `run.ts/workspace.ts` ("reads of run.ts/workspace.ts" — two files glued by `/`),
  and `swebench/git.ts` (a *proposed new file* inside a `refactor` suggestion field).
  Child transcript: `~/.config/JetBrains/PyCharm2026.3/stewart/<project>/sessions/*/task-45.json`.
- **task-45** (`scripts/run-vitest.mjs`, `scripts/sync-tsrefs.mjs` batch): failed on
  `package.json/tsconfig.json` — "JSON.parse of package.json/tsconfig.json without try/catch",
  i.e. "A *or* B" prose glued into one token by the citation regex.
- The debug log (`~/.config/JetBrains/PyCharm2026.3/stewart/debug_logs/<project>/2026-12-05.log`)
  shows the same run had a **non-converging handover loop**: `missing citation: swebench/main.ts`
  appeared 10 times with repeated "Continue from the current state" handovers — each failed
  batch burns its budget re-emitting an unpassable reply, and only `done` children are kept
  (`modules/session/src/child.ts`), so coverage degrades.

Mechanics (verified):
- `CITATION` (`checks.ts:71`) accepts `/` in path tokens, so prose `A/B` and `a/b/c` are
  indistinguishable from real relative paths.
- `slashed` tokens (`checks.ts:84,96`) hard-fail when `host.files.exists` is false; root-level
  tokens (no `/`) are tolerated.
- For `schema: "health"` replies, the `CITATION` scan runs over the **whole reply**, including
  the free-text fields of the JSON block (`checks[].command/detail`, `findings[].refactor`),
  even though the structured `path` fields are already existence-checked by `checkHealth`.
- Failure path: `taskVerify.verify` → `runCheck` fail → `taskRun.ts:195` `ts.error =
  failureText(res)` → chain handover (`handoverText`, "Continue from the current state of the
  files") → next agent repeats the same style. `repairHealth` (`taskRun.ts:129`) triggers only
  on `health_invalid` format errors, never on `citation_missing`.

## 2. Decision table (the policy)

For each `slashed` citation token that does not exist at project-root-relative position,
classify before failing:

| # | Classification | Test | Action |
|---|---|---|---|
| 1 | **Enumeration** — "A/B" prose of glued file names (`package.json/tsconfig.json`, `run.ts/workspace.ts`) | any non-final `/` segment matches a filename with extension (`/\.[A-Za-z0-9]{1,12}$/`) and the full token does not exist (structural check; does not rely on root-only `exists` or `stat`, since `FilesPort.exists` is true on directories and `run.ts` is not at root) | split on `/` into sub-tokens; bare sub-tokens skip when absent, slashed sub-tokens run through 2–5 |
| 2 | **Short-form duplicate** — token's path segments match a file cited in full elsewhere in the **same reply** | `cited` set (structured `path` fields ∪ all in-project-resolving tokens), matched by **suffix or ordered path segments** (`protocol/index.ts` → `packages/protocol/src/index.ts`, `test/protocol.test.ts` → `packages/protocol/test/protocol.test.ts`; never bare basename alone, which would false-pass `wrong-pkg/index.ts` against any `index.ts`) | pass; record `citation_shortform` (ok, non-fatal) evidence `token → full` |
| 3 | **Accidental truncation — inside project** | token resolves uniquely inside the workspace by **ancestor-prefix remount** (`P/token` exists) or **ordered-segment match**: candidate prefixes `P` = ancestor directories of (a) each scope file and (b) full-path citations in the same reply (not just `dirname(f)`, which would double the leaf dir on `swebench/main.ts` vs `packages/evals/src/swebench/main.ts`) | **auto-fix**: pass with `citation_remounted` (ok) evidence `token → resolved`; **inject `project-root=<abs root>`** into this task's next model prompt if the turn retries/repairs (§4) |
| 4 | **Valid path, related to the project** (imported library / `readRoots`) | resolved via an injected `externalCite` port on `RunCheckArgs` (wired in `taskVerify.ts` using `ProjectPaths`, since `FilesPort.list` skips `node_modules`/dotfiles and `@stewart/tasks` L4 cannot import `@stewart/tools` L5): real file under `<workspace>/node_modules/**` or canonicalized `readRoots` | **gate via `permissions.gate`** (approval card, respects `Bypass is ON` and `chat`/`always` grants without splitting webview chat segments; §5): approved → pass `citation_external_granted` (ok); denied → fail `citation_external_denied` |
| 5 | **Nothing resolves** | no candidate in 2–4 | fail `citation_missing` (current behavior — real fabrication, e.g. `swebench/nofile.ts`) |

Order matters: 1 → 2 → 3 → 4 → 5. Every action other than 5 is non-fatal or user-vetoed;
only 5 fails the task. Interpretation note: "valid path related to the project" (#4) is read
as *real, project-related but outside the tracked source tree* (dependency/library files,
`readRoots` grants); if a token resolves inside the workspace source tree it is #2/#3
(auto-fix), never #4.

## 3. Part A — prose false positives (the original refined fix)

- **A1** Extract citation checking from `modules/tasks/src/checks.ts` (already 280/300 lines)
  into `modules/tasks/src/citeChecks.ts` (mirroring `commandChecks.ts`) to stay within
  `check:boundaries` (≤300 lines) and `check:functions` (≤40 lines, complexity ≤10). Apply
  the §2 pipeline using `host.files.exists` over ancestor prefixes of `scope ∪ cited` (no
  full-workspace `host.files.list(".")` RPC walk).
- **A2** For `schema: "health"` replies, `checkCites` strips the entire ```json block
  (`reply.replace(JSON_BLOCK, "")`) before scanning prose, while seeding `cited` from the
  parsed JSON's `files[].path`, `findings[].path`, and `notChecked[]`. `checkHealth` already
  validates all structured path fields; stripping the whole block avoids scanning `command`,
  `detail`, `refactor`, `smell`, `verification`, and `name`.
- **A3** Skill guidance in the code-health skill body (`modules/roles-skills/src/defaults/`):
  cite one file per token, project-relative full paths, join alternatives with "or" never
  "/", never cite a proposed new file as if it existed (mark suggestions `proposed:`).

## 4. Part B — accidental path errors: auto-fix + `project-root` context

- **B1 Auto-fix**: on §2 rows 2–3 the check records `citation_shortform` /
  `citation_remounted` (ok) evidence and passes. No task failure, no handover. `evidenceText`
  names both forms (`token → resolved`) for the audit trail.
- **B2 `project-root` injection, scoped to that agent and that call**: when a task's verify
  fails or repairs and `res.evidence` has any citation path issue (`citation_missing` or
  `citation_remounted`), the next model attempt for **that task only** gets an explicit
  context line in the repair/handover user message:
  `project-root=<absolute workspace root> — cite files as paths relative to this root`.
  Keep `failureText(res)` (`checks.ts:15`) pure (failing evidence details only, since it feeds
  UI `task.failed` / `run.finished` banners and non-citation failures); format the
  `project-root=` hint + any `citation_remounted` mappings in `taskRun.ts` when building the
  repair or handover prompt from `deps.paths.base` (when `base !== "."`). Scoped by
  construction: lives in this task's transcript only, never in the role's system prompt,
  never persisted to role config.
- **B3 Extend repair (`taskRun.ts:92`)**:
  1. Decouple citation repair from `spec.needs?.schema === "health"` so read-only roles with
     `cites: true` (`explorer`, `reviewer`, `investigator`, `interrogator`) also get a 1-turn
     citation repair before escalating.
  2. Admit `citation_missing` in `formatRepairable` alongside `health_invalid` (and allow
     `health report: missing file <p>` when `<p>` remounts via Row 3, supplying the resolved
     path in the repair prompt so the tool-less repair turn can rewrite it).
  3. The 1-turn repair prompt lists failing tokens, any Row-3 resolutions, and the
     `project-root=` line; chain handover remains the last resort if repair fails.

## 5. Part B — related-but-external citations: user prompt

- **Gate via `permissions.gate` (approval card, not `ask_user`)**:
  `ask_user` (`Interaction` question card) closes the lead's streaming assistant segment in
  `packages/webview/src/stateHandlers.ts:54`, appends a `qa` system item to the main chat
  timeline (`state.ts:148`), lacks `taskId` in `PendingQuestion`, and ignores `Bypass is ON`
  (hanging parallel child batches in unattended runs). Routing Row 4 through
  `deps.permissions.gate(spec.runId, spec.run.controller.signal)` (same mechanism as
  `gateCommand` in `taskVerify.ts:13`, with tool `"external_citation"` and category `"read"`
  or `"external_citation"`):
  - Respects `Bypass is ON` automatically.
  - Supports `"once" | "chat" | "always" | "deny"`, so granting `"chat"` once in a parallel
    health run covers subsequent citations without spamming 10 modal cards.
  - Binds to `spec.run.controller.signal` (abort → deny) and tags `{ roleId, taskId }` without
    splitting chat segments.
- **Port boundary (`@stewart/tasks` L4 ↔ `@stewart/session` L7)**:
  `RunCheckArgs` (not `CheckInput`, which is pure turn data) gains optional
  `externalCite?: (token: string) => Promise<{ status: "allow" | "deny"; abs: string } | null>`.
  `taskVerify.ts` implements `externalCite` using `deps.paths` (`ProjectPaths` for
  `readRoots` / `node_modules` resolution) + `deps.permissions.gate`. `@stewart/tasks` stays
  at Layer 4 with zero `node:fs` or `@stewart/tools` imports.
- **Deny semantics**: task fails with `citation_external_denied`; user denial is excluded from
  B3 auto-repair so the model is not steered to re-cite a denied path.

## 6. Files touched

| File | Change |
|---|---|
| `modules/tasks/src/citeChecks.ts` | **new** (extracted from `checks.ts` to respect 300-line boundary): `CITATION` scan honoring A2 (strip ```json block when `schema === "health"`, seed `cited` from JSON paths); §2 classification pipeline (1 enumeration split → 2 segment/suffix short-form → 3 ancestor-prefix remount → 4 `externalCite` port → 5 `citation_missing`) |
| `modules/tasks/src/checks.ts` | delegate `checkCites` to `citeChecks.ts` |
| `modules/tasks/src/checkTypes.ts` | add `citation_shortform`, `citation_remounted`, `citation_external_granted`, `citation_external_denied` to `EvidenceCode`; add `externalCite?: (token: string) => Promise<{ status: "allow" \| "deny"; abs: string } \| null>` to `RunCheckArgs` |
| `modules/tasks/src/healthContract.ts` | add `citeRepairInstruction` (for non-health `cites` repair) and allow `healthRepairInstruction` to carry remount/project-root hints |
| `modules/tasks/test/checks.test.ts` | see §7 |
| `modules/tools/src/projectPaths.ts` | add `resolveExternalCitation(token: string): Promise<string \| null>` checking `<base>/node_modules/<token>` and canonicalized `readRoots` |
| `modules/session/src/taskVerify.ts` | wire `externalCite` on `RunCheckArgs` via `deps.paths.resolveExternalCitation` + `deps.permissions.gate` |
| `modules/session/src/taskRun.ts` | generalize repair to cover `citation_missing` (with or without `schema: "health"`); append `project-root=<abs>` + remount hints to repair and handover prompts (not `failureText`) |
| `modules/roles-skills/src/defaults/skills.ts` | A3 skill guidance in `code-health` (bump skill version) |
| `docs/ai_docs/ARCHITECTURE_NOW.md` | as-built note on the cites policy (same commit) |

No protocol changes. No host changes. Module layer baseline (`scripts/deps.baseline.json`)
unchanged.

## 7. Tests (positive + negative, per convention)

In `modules/tasks/test/checks.test.ts` (`runCheck cites rule` block) with a stub host FS:
1. `package.json/tsconfig.json` and `run.ts/workspace.ts` in prose → **pass** (enumeration
   split: bare sub-tokens that exist are cited, absent bare sub-tokens are skipped).
2. `protocol/index.ts` in prose + `packages/protocol/src/index.ts` in the reply's structured
   `files[]` → **pass** (ordered-segment short-form), `citation_shortform` evidence present;
   `wrong-pkg/index.ts` + `packages/protocol/src/index.ts` → **fail** `citation_missing`
   (bare basename does not false-pass a mismatched directory segment).
3. `swebench/main.ts` with `packages/evals/src/swebench/main.ts` in `check.healthScope` →
   **pass** (ancestor-prefix remount), `citation_remounted` evidence names both forms.
4. Token matching two real ancestor prefixes → **fail** (ambiguous, no auto-fix).
5. Token matching no candidate → **fail** `citation_missing` (fabrication, e.g.
   `swebench/nofile.ts`).
6. External token via `externalCite` port: `{ status: "allow", abs }` → **pass**
   `citation_external_granted`; `{ status: "deny", abs }` → **fail**
   `citation_external_denied`; `null` or no callback → **fail** `citation_missing`.
7. A2: a `citation_missing` token inside any field of the ```json block (`detail`, `refactor`,
   `smell`, `verification`, `command`) of a valid health report → **not** flagged; the same
   token in prose outside the block → flagged.
8. `failureText` stays pure (failing evidence details only); `taskRun` repair/handover user
   message includes `project-root=<abs>` when `deps.paths.base !== "."` and a citation path
   issue occurred, and omits it on non-citation failures.
9. `taskRun` repair path: a `citation_missing` failure (both `schema: "health"` and plain
   `cites: true` read-only tasks) triggers one `task.repair` with failing tokens + remount
   hints + `project-root` line; `citation_external_denied` does **not** trigger repair.

## 8. Build order

1. **T1** — Extract `modules/tasks/src/citeChecks.ts` + A2 (strip ```json block in `checkCites`
   when `schema === "health"`) + A3 (skill guidance) + tests 7.
2. **T2** — §2 classification in `citeChecks.ts` (rows 1–3: structural enumeration split,
   ordered-segment short-form, ancestor-prefix remount) + tests 1, 2, 3, 4, 5.
3. **T3** — B2/B3: `taskRun.ts` repair generalization (`cites` + `health`), `project-root`
   prompt injection on repair/handover + tests 8, 9.
4. **T4** — §2 row 4 external policy: `ProjectPaths.resolveExternalCitation`,
   `RunCheckArgs.externalCite`, `taskVerify.ts` `permissions.gate` wiring + test 6.
5. Docs: `ARCHITECTURE_NOW.md` as-built section, this file's status → implemented (→
   `docs/archived_v3/` when done).

## 9. Resolved design decisions

- **Remount scope (T2)**: candidate prefixes are ancestor directories of (a) scope files and
  (b) same-reply valid citations, probed via `host.files.exists` (no workspace-wide
  `host.files.list` walk).
- **External prompt mechanism (T4)**: use `permissions.gate` (`approval.request`) instead of
  `Interaction` `ask_user` so `Bypass is ON` and `"chat"`/`"always"` grants work and parallel
  child prompts do not split lead chat segments or inject `qa` bubbles.
- **Regex vs pipeline**: keep `CITATION` regex unchanged; handle enumerations structurally in
  step 1 so non-root `run.ts/workspace.ts` and root `package.json/tsconfig.json` both work.

