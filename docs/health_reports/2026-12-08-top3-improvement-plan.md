# Top-3 health-report improvement plan — 2026-12-08

Date: 2026-12-08. Companion to the [health report](2026-12-08-project-health.md). Evidence lines verified against code at planning time; plan was interrogated against the codebase and revised per the interrogation findings.

Scope: the top three open issues from the 2026-12-08 health report, in severity order:

1. **HIGH** — shell substitution inside double quotes not flagged (`modules/permissions/src/shell.ts:58`) — open since 2026-11-24, caps the merged score at Yellow.
2. **MED** — ADF link mark renders the wrong href (`modules/atlassian/src/adf.ts:17`) — renders `[text]()` when the mark has no attrs.
3. **MED** — stale `qualified` shape cast in the role form (`packages/webview/src/rolesSection.tsx:16`) — re-scoped by interrogation to **hygiene, not a bug** (see M3).

---

## M1 — Fix `inDouble` subshell bypass (HIGH)

**Fix.** `modules/permissions/src/shell.ts:58-66` — make the `inDouble` scanner return fatal on `isSubshell` (backtick / `$(`), mirroring the `inPlain` check at line 92. `echo "$(id)"` will then yield `null` from `splitShellPrograms` instead of `["echo"]`.

**Scope boundary (stated, not accidental).**
- `$VAR` / `${...}` expansion inside double quotes **remains parseable** after this fix. Fail-closed is limited to command substitution, matching `inPlain`. Do **not** claim "all quoted injection handled"; a `FOO="$A"` segment still runs the parser on the assignment-free view.
- **Both sinks are closed, but only the grants sink is the proven bypass.** `modules/tools/src/policy.ts:92-93` rejects `<`/`>` before the scanner, which blocks redirect-based payloads only; a non-redirect payload such as `cat "$(rm x)"` reaches `splitShellPrograms` at `policy.ts:96`, gets `["cat"]` today, and passes the read-only check. After the fix it returns `null` → `fail(...)`. So the read-only check is hardened too (add a test, see below). Verified with a throwaway vitest run (since removed): `checkReadOnlyCommand('cat "$(rm x)"', …)` and `cat "$(pwd)/x"` both pass today. Grants sink: `grants.ts:44-46` (auto-approve) and `record()` at `grants.ts:54-59`.

**Accepted side effects (note in commit message; not regressable):**
- Commands containing quoted command substitution now return `null` from the scanner → `grant()` records a **category** grant (all COMMANDS) instead of a **program** grant, and `isGranted` prompts. A user who approved `echo "$(id)"` gets coarser coverage than today's `["echo"]` program grant — intended fail-closed direction.
- Extra approval prompts for legitimate commands like `echo "$(date)"` in a granted context.
- Read-only roles (`checkReadOnlyCommand`) now reject quoted-substitution commands such as `cat "$(pwd)/x"`; the error hint is the generic "command ... not allowed", acceptable.

**Test changes (MUST — current assertions contradict the fix):**
- **Flip only** the double-quoted line in `modules/permissions/test/shell.test.ts:24-28`: `splitShellPrograms('echo "$(id)"')` → `null`. **Keep** the single-quoted `echo '\`id\`'` and `'a"b' "c'd"` lines at `["echo"]` (single-quoted substitution is literal; flipping them would pin a regression). **Add** a double-quoted backtick case `echo "\`id\`"` → `null`. Split/rename the test: its title "does not reject substitutions inside quotes" becomes half wrong (e.g. "rejects substitutions inside double quotes" / "accepts them inside single quotes"). Without the flip the stated check fails.
- **Keep** unquoted forms (`edgeCases.test.ts:16-19`) at `null`.
- **Add** a grants-level regression mirroring the Dec-07 companion-fix pattern (`edgeCases.test.ts:55-64`): with only `echo` granted, `isGranted('echo "$(id)"')` and `isGranted('echo "`id`"')` are `false`; approving them records a **category** grant, not a program grant.
- **Add** a read-only regression in `modules/tools` tests: `checkReadOnlyCommand('cat "$(rm x)"', role)` throws; `cat "plain"` still passes.
- **Add** a positive guard: escaped `\$(` inside double quotes (`echo "\$(id)"`) stays parseable (the `\` branch consumes it before the subshell check).

**Check.** `cd modules/permissions && ./node_modules/.bin/vitest run` **and** `cd modules/tools && ./node_modules/.bin/vitest run` (the scanner has three call sites: `grants.ts:45`, `grants.ts:55`, `policy.ts:96`).

---

## M2 — Fix ADF no-attrs link rendering (MED)

**Fix.** `modules/atlassian/src/adf.ts:17` — read `href` from the **mark's own attrs** only and string-guard it (`typeof m.attrs?.href === "string"`; today it is unguarded, so a non-string value would render as `[object Object]`), and drop the `attrText(n, "href")` read on the *text* node, which never carries `href`. Degrade policy for a link mark with no href: render the link text as **plain text** (no `[text]()` artifact).

**Test changes (MUST):**
- **Rewrite** the existing assertion at `modules/atlassian/test/adf.test.ts:66` which pins the buggy behavior: `marks: [{ type: "link" }]` → `*em*[ link-nomark]()\nff`. After the fix it must render the link text as plain text (i.e. `*em* link-nomark\nff`; the text node is `" link-nomark"` with a leading space, which must be preserved).
- **Add** a test for a non-string `href` (e.g. `attrs: { href: 5 }`) → plain text.
- **Keep** the with-attrs test (`adf.test.ts:16-19`, `attrs.href` → `[link](https://example.com)`) passing — the `m.attrs?.href` fallback path already works whenever the mark has an href.

**Out of scope.** Verifying the live Atlassian ADF shape (health report: "live ADF shape untested"). The typed `Node` at `adf.ts:2` already models `marks[].attrs`; reading the mark's own attrs is the only shape consistent with the repo.

**Check.** `cd modules/atlassian && ./node_modules/.bin/vitest run`.

---

## M3 — Hygiene: replace local `ModelCapsView` with the shared `Qual` type (MED → hygiene)

**Interrogation resolution: M3 is not a bug.** The cast is harmless but misleading.
- Runtime shape is `Qual` — `modules/models/src/caps.ts:17-27`, produced via `modules/config/src/schema.ts:19-25` (`qualified: z.object({ agent: qual.optional(), function: qual.optional() }).optional()`).
- `packages/webview/src/rolesSection.tsx:10,16-18` already reads exactly `{passed, version}` — matching core semantics at `modules/roles-skills/src/chain.ts:45-48` (`q?.passed === true` and `version >= QUAL_MIN_VERSION = 2`). The webview's `(q.version ?? 0) >= 2` is *stricter*, never looser, than core.
- The health report's "matches no other typed shape" claim is refuted: `{passed, version}` is a subset of `Qual`. It only doesn't match `SetupProbeItem.qualified` (different feature, different shape by design).

**Fix (type-only).** Remove the local `ModelCapsView` in `packages/webview/src/rolesSection.tsx` and type the cast without a hand-rolled shape. **Constraint:** `@stewart/webview` depends only on `@stewart/protocol`; importing `Qual` from `modules/models` would add a dependency (fails `check:layers` / the dep-count ratchet). **Decision: option (b).** The wire type is `modelCaps?: Record<string, unknown>` (`packages/webview/src/bridge.ts:62`), so a protocol type would be a wire change plus a mandatory ARCHITECTURE_NOW update for no benefit. Keep the local type, rename `ModelCapsView` → `QualView`-based shape, add a comment that it is a structural subset of `models` `Qual` and that `>= 2` mirrors `QUAL_MIN_VERSION` (core uses `qualPassed`, `caps.ts:30`). The same ad-hoc cast exists at `agentExtra.tsx:141`; reuse the one type there if trivial. No models dependency.

**FORBIDDEN.** Any change to the filtering predicate (`q?.passed === true` / `version >= 2` handling) — that would regress against `chain.ts` semantics.

**Test.** Add one webview test asserting the role form lists the expected agent candidates for a realistic `modelCaps` payload (a `qualified: { agent: { passed: true, version: 2, ... }, function: { ... } }` entry, plus a negative case where `passed: false` is excluded).

**Check.** `cd packages/webview && ./node_modules/.bin/vitest run`.

---

## M4 — Doc sync + full gate verification

**Update `docs/ai_docs/ARCHITECTURE_NOW.md` only where the changed surfaces warrant it:**
- (a) the shell-parser description if it asserts the old quoted-substitution behavior — grep `docs/` for any statement of `splitShellPrograms` handling of `$(` / backticks inside double quotes before editing.
- (b) `PERMISSIONS.md`: lines ~47-56 list what is unparseable (→ category grant only); add "command substitution (`$(` / backtick) anywhere, including inside double quotes" there, and note `$VAR` inside double quotes stays parseable. Current text has no statement of the old behavior, so this is an addition, not a correction. ARCHITECTURE_NOW line 47 mentions only "shell program splitter" with no quoting claim, so nothing there to correct. Also note `PERMISSIONS.md:47` names `ShellCommandSplitter`, but no such class exists in code (the scanner is `ShellScanner`, `shell.ts:30`) — fix the name while editing.
- Per AGENTS.md, doc edits land in the same commit as the code change; commit per milestone (M1, M2, M3), never push.

**Trigger:** the PERMISSIONS.md addition is required (behavior change); ARCHITECTURE_NOW only if `pnpm check:docs` fails.

**Full verification (all in the project root):**
1. `pnpm check:docs`
2. `pnpm -r typecheck`
3. `pnpm -r test` (cross-module drift across the three scanner call sites)
4. `pnpm check:layers` (M3 must not add a webview dependency), `pnpm check:functions`, `pnpm check:boundaries`
5. `pnpm test:coverage` for `permissions`, `atlassian`, `webview` (≥90% line / ≥80% branch)

---

## Out of scope for this plan

- Findings 4–9 of the health report (sidecar listener growth, MessageItem dead param, dead code, setup-wizard doc/code mismatch, JetBrains/VS Code host lows).
- All unverified hypotheses (`claudeCode.ts:208` orphan, `credentials.ts:144`, `secretScan.ts:89`, `composerController.ts:88` double-slash, `policyGate.ts:12` unpruned Set, `state.ts` god-object).
- `$VAR`/`${...}` expansion inside double quotes (see M1 scope boundary) — candidate for a follow-up if warranted.
