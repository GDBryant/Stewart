# Citation path policy — build spec

Status: implemented (2026-12-05). Buildable spec for [the plan](CITATION_PATH_POLICY_PLAN.md) (policy table = plan §2).
Line references verified against `781bd2d`.

## 0. Deviations from the plan (verified against code)

| # | Plan text | Finding | Spec decision |
|---|---|---|---|
| D1 | gate category `"read"` or `"external_citation"` | `Grants.record` on a `kind:"other"` preview grants the **whole category** (`grants.ts:58-70`); `OTHER` would let one `chat` grant cover every `OTHER` tool | dedicated category `EXTERNAL_CITES`, preview `{kind:"other", category:"EXTERNAL_CITES"}`; never `OTHER` |
| D2 | — | `CITATION` (`checks.ts:71`) accepts `a/../../x.ts` | a token with a `..` or empty segment skips rows 1–4 → row 5 |
| D3 | — | `CITATION` requires an alnum first char, so `/opt/lib/x.py` scans as `opt/lib/x.py` | `resolveExternalCitation` also tries `/` + token against `readRoots` |
| D4 | repair prompt built from failing tokens / remount hints | `Evidence` is `{code, ok, detail}`; parsing `detail` is fragile | add optional `Evidence.cite?: { token: string; resolved?: string; candidates?: string[] }` (not on the wire: `evidenceText` still sends `detail` only) |
| D5 | change `taskRun.ts` | `taskRun.ts` is 264/300 lines | pure repair planning + hint text go to new `modules/session/src/citeRepair.ts`; `taskRun.ts` keeps orchestration |
| D6 | hint from `res.evidence` on handover | `c.st.last` is stale when a later attempt fails before verify (`turn_limit`, error) | hint stored on `TaskState.citeHint`, set after a failed verify, cleared where `ts.error` is cleared |
| D7 | — | repair re-runs `verify`; a `once` grant would prompt twice for the same path | per-task memo `TaskState.externalCites: Map<abs, "allow" \| "deny">` |
| D8 | row 2 "pass" | two cited files can both match (`src/index.ts` vs `packages/a/src/index.ts`, `packages/b/src/index.ts`) | row 2 passes on ≥1 match (all are cited in full); only row 3 needs uniqueness |
| D9 | — | plan is silent on `:line` for rows 2–4 | row 2/3: line checked against the resolved file(s); row 4: line not checked (no read port) |
| D10 | A3 new guidance | `code-health` v5 already says "Cite exact workspace-relative paths individually, never abbreviated or joined" | A3 adds only the `or`-not-`/` and `proposed:` sentences; bump to v6 |
| D11 | A3: `proposed:` is skill guidance only | a proposed file in prose would cost a repair turn every time | the checker honours a `proposed:` marker (§3.3 step 2, §3.4); recorded as `citation_proposed` |

## 1. Invariants

- Only row 5 (`citation_missing`), `citation_bad_line`, and a user deny (`citation_external_denied`) fail a task.
- `proposed:` never hides a real file: a marked token that exists is checked as a normal citation; a token is exempt only when **every** occurrence in the prose is marked.
- A token that exists project-root-relative behaves exactly as today (`cited` / `citation_bad_line`). Bare tokens (no `/`) keep today's rule: counted only when they exist.
- `@stewart/tasks` stays L4: no `node:fs`, no `@stewart/tools` import. No workspace-wide `files.list`.
- Structured health paths are still validated by `checkHealth`; a wrong structured path never passes (it becomes repairable, §5.3).
- No protocol, host or `scripts/deps.baseline.json` change. `check:functions` baseline stays empty.

## 2. Types (`modules/tasks/src/checkTypes.ts`)

```ts
export type EvidenceCode = … | "citation_shortform" | "citation_remounted" | "citation_external_granted" | "citation_external_denied" | "citation_proposed";

export interface Evidence {
  code: EvidenceCode; ok: boolean; detail: string;
  /** Citation path facts for repair/handover hints; never sent on the wire. */
  cite?: { token: string; resolved?: string; candidates?: string[] };
}

export interface ExternalCite { status: "allow" | "deny"; abs: string }

export interface RunCheckArgs {
  …
  /** Resolves a token outside the tracked tree (dependency / readRoots) and gates it; null = not external. */
  externalCite?: (token: string, near: string[]) => Promise<ExternalCite | null>;
}
```

`near` = `ancestorsOf(known)` (deepest first, same 64 cap as row 3): the workspace package dirs whose nested `node_modules` are searched.

Export `ExternalCite` and `citeRepairInstruction` from `api.ts`.

## 3. `@stewart/tasks` changes

### 3.1 File layout

| File | Content | Budget |
|---|---|---|
| `healthContract.ts` | + `JSON_BLOCK`, `scopeOf` (moved from `checks.ts`), `citeRepairInstruction`, `hints?` param on `healthRepairInstruction` | — |
| `citeResolve.ts` (new, pure, no IO) | `splitEnumeration`, `segmentMatch`, `ancestorsOf`, `unsafeToken` | ≤120 lines |
| `citeChecks.ts` (new) | `CITATION`, `citations`, `checkCites`, `remount` (IO via `host.files` + `externalCite`) | ≤200 lines |
| `checks.ts` | drop lines 71–107; `checkHealth` calls `remount` for missing paths (§5.3) | <300 |

Import direction: `checks → citeChecks → citeResolve`, all → `healthContract`; no cycle.

### 3.2 Pure helpers (`citeResolve.ts`)

```ts
const EXT = /\.[A-Za-z0-9]{1,12}$/;
/** `..`/empty segment, backslash or drive prefix: never auto-resolved. */
export function unsafeToken(p: string): boolean;
/** Row 1. Cut after every non-final segment matching EXT; null when no non-final segment matches.
 *  "run.ts/workspace.ts" → ["run.ts","workspace.ts"]; "a/b.ts/c/d.ts" → ["a/b.ts","c/d.ts"]. */
export function splitEnumeration(p: string): string[] | null;
/** Rows 2/3. Basenames equal AND token dir segments are an ordered subsequence of full's dir segments.
 *  ("protocol/index.ts","packages/protocol/src/index.ts") true; ("wrong-pkg/index.ts", same) false. Token must have ≥2 segments. */
export function segmentMatch(token: string, full: string): boolean;
/** Proper ancestor dirs of each path, deduped, deepest first, excluding "" (root). */
export function ancestorsOf(paths: string[]): string[];
```

### 3.3 Pipeline (`citeChecks.ts`)

```ts
export async function checkCites(args: RunCheckArgs, out: Evidence[]): Promise<void>;
/** Row 3 resolver, shared with checkHealth. */
export async function remount(token: string, known: string[], exists: (p: string) => Promise<boolean>): Promise<string[]>;
```

`checkCites` steps:

1. **Text + seeds (A2).** `health = check.schema === "health"`. `prose = health ? reply.replace(JSON_BLOCK, "") : reply` (all blocks stripped, valid or not). `structured` = when exactly one block parses to an object: string values of `files[].path`, `findings[].path`, `notChecked[]`; anything malformed → `[]` (no throw; `checkHealth` reports it).
2. **Scan.** `citations(prose)` as today (dedupe by raw match, split `:line`), plus `proposed: boolean` per citation (§3.4): true only when every occurrence of that raw match is marked.
3. **Memoized `exists`**: one `Map<string, Promise<boolean>>` per `checkCites` call, `.catch(() => false)`.
4. **Pass 1 — direct.** For each citation where `exists(path)`: today's `cited` / `citation_bad_line` evidence. `known` = direct hits with `/` ∪ `structured` entries that exist ∪ `(check.healthScope ?? []).map(scopeOf).path` that exist (deduped).
5. **Pass 2 — each remaining citation**, in order:
   - not `slashed` → skip (unchanged).
   - `proposed` → pass `citation_proposed`; rows 1–5 skipped (no split, no remount, no external gate). Not added to `known`.
   - `unsafeToken` → row 5.
   - **Row 1** `splitEnumeration(path)` non-null → for each part: bare → `exists` ? `cited` : skip; slashed → `exists` ? `cited` : rows 2–5 with `cite.token` = the part. `:line` of the original token is dropped. Parts are not re-split.
   - **Row 2** `matches = known.filter(k => segmentMatch(path, k))`, taken only from *cited* members of `known` (direct hits ∪ structured; scope-only files excluded). `≥1` → line check: ok when `line` is in range for at least one match, else `citation_bad_line`; pass `citation_shortform`.
   - **Row 3** `cands = await remount(path, known, exists)`:
     - `remount` = dedupe of `{P/token : P ∈ ancestorsOf(known), exists(P/token)}` ∪ `{k ∈ known : segmentMatch(token, k)}`. Probe cap: first 64 ancestors (deepest first).
     - 1 candidate → line check against it; pass `citation_remounted`.
     - ≥2 → fail `citation_missing`, `cite.candidates` = sorted candidates (max 5).
   - **Row 4** `args.externalCite` present → `r = await externalCite(path, ancestorsOf(known).slice(0, 64))`; `allow` → `citation_external_granted`; `deny` → `citation_external_denied` (fail); `null`/throws → row 5.
   - **Row 5** fail `citation_missing`.

Evidence text (exact):

| Code | ok | `detail` | `cite` |
|---|---|---|---|
| `citation_proposed` | true | `proposed (not checked): <token>` | `{token}` |
| `citation_shortform` | true | `cited: <token> → <full>` (first match) | `{token, resolved}` |
| `citation_remounted` | true | `cited: <token> → <resolved> (remounted)` | `{token, resolved}` |
| `citation_external_granted` | true | `cited (external, approved): <token> → <abs>` | `{token, resolved: abs}` |
| `citation_external_denied` | false | `external citation denied: <token>` | `{token}` |
| `citation_missing` (none) | false | `missing citation: <token>` (unchanged) | `{token}` |
| `citation_missing` (ambiguous) | false | `ambiguous citation: <token> (<c1>, <c2>…)` | `{token, candidates}` |

### 3.4 `proposed:` marker

```ts
const PROPOSED = /proposed:[\s`"'*_]*$/i;
/** True when the text before the match ends with `proposed:` (only whitespace or markdown quoting between). */
function isProposed(prose: string, index: number): boolean; // PROPOSED.test(prose.slice(Math.max(0, index - 32), index))
```

- Applies to the single token directly after the marker. In `proposed: a/x.ts and a/y.ts` only `a/x.ts` is exempt.
- Matches `proposed: a/x.ts`, ``proposed: `a/x.ts` ``, `**Proposed:** a/x.ts`. Does not match `proposed a/x.ts`, `proposed file: a/x.ts`, or a marker on the previous sentence.
- A marked token that exists is handled in pass 1 as a normal `cited` / `citation_bad_line` (the marker is ignored).
- A marked bare token (no `/`) is skipped as today; no evidence.
- Health reports: the json block is stripped first, so the marker matters only in prose.
- `citation_proposed` evidence is ok, appears in `check.result`, and is ignored by `citeHint` / `repairPlan`.

### 3.5 Instructions (`healthContract.ts`)

```ts
export function healthRepairInstruction(errors: string, hints?: string): string;   // appends `\n${hints}` when set
export function citeRepairInstruction(errors: string, hints?: string): string;
```

`citeRepairInstruction` text: `The previous reply failed the citation check: ${errors}. Rewrite the previous reply with every file citation as one existing project-root-relative path per token (no short forms, no "a.ts/b.ts"; join alternatives with "or"). For a file that does not exist: remove it, or if it is a suggested new file write it as "proposed: <path>". Do not use tools or change conclusions. Return only the corrected final answer.` + hints.

## 4. External citations (row 4)

### 4.1 `modules/tools/src/projectPaths.ts`

```ts
/** Absolute path of a citation outside the tracked tree, or null: `<base>/node_modules/<token>` (via host.files.exists),
 *  else a real file under a canonical readRoot (`<root>/<token>` or `/<token>`), containment re-checked after realpath. */
async resolveExternalCitation(token: string, near: string[] = []): Promise<string | null>;
```

- Reject (null) when `base === "."`, token has `..`/empty segments, or `deniedDirReason` hits.
- node_modules: probe `<P>/node_modules/<token>` via `host.files.exists` for each `P` in `near` (deepest first, entries with `..` or a denied dir skipped), then root `node_modules/<token>`; first hit → `absolute(...)`.
- readRoots: for each `canonicalRoots()` root `r`, candidates `r + "/" + token` and `"/" + token`; `fsp.realpath` then require `canon === r || canon.startsWith(r + "/")` (same rule as `resolveExternal`). Errors → next candidate.
- Limit (documented): nested `node_modules` are searched only under ancestors of files cited or scoped in the same reply.

### 4.2 `modules/session/src/taskVerify.ts`

```ts
function externalCite(c: Ctx): (token: string, near: string[]) => Promise<ExternalCite | null>
```

- `abs = await deps.paths.resolveExternalCitation(token, near)`; null → null.
- Memo: `ts.externalCites ??= new Map()`; hit → `{status, abs}` without prompting.
- Gate exactly like `gateCommand` (`taskVerify.ts:13`): `deps.permissions.gate(spec.runId, spec.run.controller.signal)`, call `{ id: \`cite-${spec.taskId ?? spec.role.id}-${n}\`, name: "external_citation", arguments: { path: abs, cited: token } }`, preview `{ kind: "other", category: "EXTERNAL_CITES" }`, meta `{ roleId, taskId? }`.
- `approved` → `allow`; `rejected` (deny or abort) → `deny`. Store in memo.
- `runCheck({ …, externalCite: externalCite(c) })`.

Bypass, `chat` and `always` grants come from `Permissions.decide`/`ask` unchanged. Add `EXTERNAL_CITES` to `docs/ai_docs/PERMISSIONS.md` categories.

## 5. Repair and handover (`@stewart/session`)

### 5.1 `TaskState` (`turnState.ts`)

```ts
/** project-root + remount hints from the last failed verify; cleared with `error` at each attempt start. */
citeHint?: string;
externalCites?: Map<string, "allow" | "deny">;
```

### 5.2 New `modules/session/src/citeRepair.ts` (pure)

```ts
/** Hint lines for the next prompt, or undefined when no citation path issue occurred. */
export function citeHint(res: CheckResult, base: string): string | undefined;
/** What a 1-turn tool-less repair should say, or null when the failure is not repairable. */
export function repairPlan(res: CheckResult, health: boolean, hint: string | undefined, fallbackError: string): { reason: string; instruction: string } | null;
```

`citeHint`: trigger = any evidence with code `citation_missing` or `citation_remounted`, or `health_invalid` carrying `cite`. Lines:
- `project-root=<base> — cite files as paths relative to this root` (omitted when `base === "."`)
- per evidence with `cite.resolved`: `<token> → <resolved>`; per `cite.candidates`: `<token> is ambiguous: <c1> | <c2>` (dedupe, max 10).
Returns undefined when no line results.

`repairPlan`: `failed = res.evidence.filter(e => !e.ok)`; null when empty. Each failed item must be repairable:
- `health_invalid` without `missing file` / `scope not covered` (today's rule), **or** `health_invalid` with `cite?.resolved` (§5.3) — both only when `health`;
- `citation_missing` (any task with `cites`).
Anything else (`citation_external_denied`, `citation_bad_line`, `no_read`, `command_*`, …) → null.
Result: `health` → `{ reason: "health report format", instruction: healthRepairInstruction(failureText(res) || fallbackError, hint) }`; else `{ reason: "citations", instruction: citeRepairInstruction(failureText(res), hint) }`.

### 5.3 `checkHealth` remount hint (`checks.ts:241-245`)

For each missing structured path `p`: `cands = await remount(p, scopePaths ∪ existing structured paths, exists)`. Exactly one → evidence `{ code: "health_invalid", ok: false, detail: \`health report: missing file ${p} (did you mean ${c}?)\`, cite: { token: p, resolved: c } }`; otherwise today's detail, no `cite`. Still fails; becomes repairable via §5.2.

### 5.4 `taskRun.ts`

- Delete `formatRepairable`, `canRepair`; rename `repairHealth` → `repair`:
  ```ts
  const plan = !ts.repairAttempted && c.st.last ? repairPlan(c.st.last.res, spec.needs?.schema === "health", ts.citeHint, ts.error ?? "invalid report") : null;
  if (!plan) return false;
  ts.repairAttempted = true;
  deps.bus.emit({ kind: "task.repair", ...evBase(spec), reason: plan.reason });
  spec.transcript.push({ role: "user", content: plan.instruction });
  ```
  Non-health tasks without `spec.needs?.cites` never produce `citation_missing`, so no extra guard.
- `tryAgent` and `repairResult`: after a failed verify set `ts.citeHint = citeHint(res, deps.paths.base)` next to `ts.error = failureText(res)`. `tryAgent` clears `ts.citeHint` **after** `escalate` (same place `ts.error` is reset).
- `escalate`: `content: handoverText(…) + (ts.citeHint ? \`\n${ts.citeHint}\` : "")`. `handover.ts` and `failureText` unchanged.
- `askAndRetry`: unchanged (lead has no `cites`).

Flow for a `citation_missing` child: verify fail → 1 repair turn (no tools, 1 turn) → re-verify → pass = done; fail = normal chain handover carrying the hint. One repair per task (`repairAttempted`), as today.

## 6. Skill text (A3) — `modules/roles-skills/src/defaults/skills.ts`

`code-health` v5 → v6, last line becomes: `… Cite exact workspace-relative paths individually, never abbreviated or joined; write alternatives as "a.ts or b.ts", never "a.ts/b.ts". Mark each suggested new file as "proposed: <path>", one marker per path. Mark verified only on direct evidence.`
`project-health` step 2 unchanged. Update any skill-version snapshot test.

## 7. Tests

`modules/tasks/test/citeResolve.test.ts` (new, pure): `splitEnumeration` (two-file, mixed `a/b.ts/c/d.ts`, no split → null, dotted dir `v1.2/x.ts`), `segmentMatch` (suffix, ordered gap, wrong dir, basename-only token rejected, order reversed rejected), `ancestorsOf` (dedupe, no root), `unsafeToken` (`..`, `//`, backslash).

`modules/tasks/test/checks.test.ts`, `runCheck cites rule` (uses `fakeHost(files)`; note `exists` is true for directories):

| # | Setup | Expect |
|---|---|---|
| 1 | prose `package.json/tsconfig.json`, both at root | pass, two `cited` |
| 1b | prose `run.ts/workspace.ts`, neither at root | pass, no evidence |
| 1c | prose `src/a.ts/src/nofile.ts` | fail `citation_missing` `src/nofile.ts` |
| 2 | health reply, `files[].path = packages/protocol/src/index.ts`, prose `protocol/index.ts` | pass, `citation_shortform` |
| 2b | same + prose `wrong-pkg/index.ts` | fail `citation_missing` |
| 2c | two cited `…/a/src/index.ts`, `…/b/src/index.ts`, prose `src/index.ts` | pass (D8) |
| 2d | `protocol/index.ts:999` | fail `citation_bad_line` |
| 3 | `healthScope: ["packages/evals/src/swebench/main.ts"]`, prose `swebench/main.ts` | pass, `citation_remounted`, detail names both |
| 4 | `x/a.ts` exists under two known ancestors | fail, detail `ambiguous citation`, `cite.candidates` length 2 |
| 5 | `swebench/nofile.ts` | fail `citation_missing` |
| 5b | `src/../../etc/x.ts` with a matching remount | fail `citation_missing` (D2) |
| 6 | `externalCite` → `allow` / `deny` / `null` / absent / throws | `citation_external_granted` pass / `citation_external_denied` fail / `citation_missing` ×3 |
| 6b | token exists in project | `externalCite` not called |
| 7 | valid health report with `swebench/git.ts` in each of `detail`, `refactor`, `smell`, `verification`, `command` | pass; same token in prose → fail |
| 7b | `schema` unset, same json block | token flagged (strip is health-only) |
| 7c | health reply with invalid JSON | `health_invalid` only, no throw |
| P1 | prose `proposed: swebench/git.ts`, file absent | pass, `citation_proposed` |
| P2 | ``proposed: `swebench/git.ts` `` and `**Proposed:** swebench/git.ts` | pass |
| P3 | `proposed: swebench/git.ts` and later unmarked `swebench/git.ts` | fail `citation_missing` |
| P4 | `proposed: a/x.ts and a/y.ts`, both absent | `citation_proposed` for `a/x.ts`, fail for `a/y.ts` |
| P5 | `proposed: src/a.ts:999`, `src/a.ts` exists with 3 lines | fail `citation_bad_line` (marker ignored) |
| P6 | `proposed file: a/x.ts`, `proposed a/x.ts` | fail `citation_missing` |
| P7 | `proposed: zod/lib/x.js` with `externalCite` set | pass, `externalCite` not called |
| 8 | health report `files[].path = swebench/main.ts`, scope has the full path | `health_invalid` with `did you mean` + `cite.resolved` |
| 9 | regression: all existing cites tests unchanged |

`modules/tools/test` (`projectPaths`): `resolveExternalCitation` — root node_modules hit, nested `packages/a/node_modules` hit via `near` (and miss without it), deepest `near` wins over root, readRoot relative hit, readRoot absolute-sans-slash hit (tmp dir), symlink escaping the root → null, `..` → null, no readRoots and no node_modules → null, `base "."` → null.

`modules/session/test/citeRepair.test.ts` (new, pure): `citeHint` with/without `base "."`, remount line, ambiguous line, non-citation failure → undefined; `repairPlan` matrix (health format, health missing-file with/without `cite`, plain `citation_missing`, mixed with `citation_bad_line` → null, `citation_external_denied` → null, `scope not covered` → null).

`modules/session/test/session.test.ts` (next to the health-repair tests at :1017):
- read-only child, non-health, reply cites `src/nofile.ts` then repaired → one `task.repair` (`reason: "citations"`), no `run.escalated`, repair user message contains `project-root=`.
- health child `citation_missing` in prose → one `task.repair`.
- repair fails → one `run.escalated`; handover message contains `project-root=` and the failing token.
- failure with `no_read` only → no `task.repair`, handover has no `project-root=`.
- attempt 1 fails verify on citations, attempt 2 ends `turn_limit` → third handover has no stale `project-root=` (D6).
- external: resolver hit + interaction answers `deny` → task failed `external citation denied`, no `task.repair`; `chat` → second child with another external token gets no second `approval.request`; bypass on → no `approval.request`; repair re-verify does not re-prompt (D7).
- existing :1017, :1053, :1134 tests stay green unchanged.

## 8. Build order (one commit each; each ends green on the listed gates)

| Step | Scope | Gates |
|---|---|---|
| T1 | §3.1 extraction (no behavior change) + A2 strip/seed + `proposed:` marker (§3.4) + §6 skill; tests 7, 7b, 7c, P1–P6, 9 | tasks + roles-skills tests/typecheck |
| T2 | `citeResolve.ts`, rows 1–3, `Evidence.cite`; tests 1–5b, `citeResolve.test.ts` | tasks tests/typecheck |
| T3 | §5 (`citeRepair.ts`, `taskRun.ts`, `TaskState`, `checkHealth` hint, instructions); test 8 + session tests | tasks + session tests/typecheck |
| T4 | §4 (`resolveExternalCitation`, `externalCite`, gate, memo); tests 6, 6b, P7 + tools/session tests | tasks + tools + session tests/typecheck |
| T5 | `ARCHITECTURE_NOW.md` (`tasks` row :50, delegate §:113, repair path), `PERMISSIONS.md`, plan status → implemented, move both docs to `docs/archived_v3/`, update `AGENTS.md` refs | full: `pnpm -r test`, `pnpm -r typecheck`, `pnpm test:coverage`, `pnpm check:layers`, `check:boundaries`, `check:cycles`, `check:tsrefs`, `check:docs`, `check:functions` |

`ARCHITECTURE_NOW.md` is touched in T1–T4 too wherever a commit changes run paths (hard rule); T5 is the final consolidation.

## 9. Acceptance

- Replaying the task-44 and task-45 replies (fixtures from the child transcripts, trimmed) through `runCheck` passes with zero failing evidence; `swebench/git.ts` in prose passes only when marked `proposed:`.
- `swebench/nofile.ts` still fails.
- A citation failure costs at most one tool-less turn before any handover.
- All gates in T5 pass; coverage ≥90% line / ≥80% branch for `tasks`, `tools`, `session`.

## 10. Resolved questions

1. `node_modules/<pkg>/x.js` written in full keeps passing ungated via `host.files.exists` (unchanged behavior).
2. Row 4 searches nested workspace `node_modules` under `near` (§2, §4.1).
3. The checker honours `proposed:` (§3.4). Accepted trade-off: a fabricated path labelled `proposed:` passes, visibly, as `citation_proposed`.
4. `citation_bad_line` stays non-repairable.
