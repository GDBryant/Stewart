# Project health — 2026-12-08

Full-repo code-health run (project-health skill): 49 auditor batches (392 files / 35,463 LOC declared) + 1 project-checks tester. Languages: TypeScript/JS (modules, packages, hosts/vscode, scripts) and Kotlin (hosts/jetbrains). Eval fixtures under `packages/evals/fixture` are deliberate-fault fixtures (not product code). Generated surface: `hosts/vscode/webview/webview.js` (checked-in esbuild output of `packages/webview/src`) was audited as an artifact, not as source.

## Summary

- **Merged score: 9.7/10 (Green)** — checked 384/384 scopes, 35,173 LOC, 0 unmeasured files.
- **Final band: capped at Yellow (≤9.4)** due to one confirmed high-severity security finding (below), carried open since 2026-11-24.
- All core project gates **pass** (below); no test skips found; coverage thresholds (≥90% line / ≥80% branch per package, Kover for Kotlin) met everywhere.
- 3408 functions measured; 48 with >10 branches, 1 with >60 lines, 1 file >500 lines (`modules/atlassian/src/tools.ts`, 663), 7 spots of nesting ≥4.

## Project gates (run 2026-12-08)

| Gate | Result |
|---|---|
| `pnpm -r build` | pass |
| `pnpm -r typecheck` | pass |
| `pnpm -r test` / `pnpm test:coverage` | pass — every package above 90/80 (e.g. sidecar 98.49/89.93, vscode 95.95/93.75, evals 97.13/94.84) |
| `./gradlew test koverVerify` | pass (BUILD SUCCESSFUL, 49 s) |
| `pnpm check:layers` | pass (21 modules) |
| `pnpm check:boundaries` | pass (3 size warnings >300: setup/probe.ts 309, protocol/index.ts 308, webview/state.ts 328; 1 known violation, 0 new) |
| `pnpm check:cycles` | pass (324 modules, 783 deps) |
| `pnpm check:tsrefs` | pass |
| `pnpm check:docs` | pass (v3.2.3, 21 modules) |
| `pnpm check:functions` | pass (0 baselined offenders) |
| test-skip scan (`test.skip`/`it.only`/…) | pass — none found |

Not run: `pnpm test:scripts` (secondary gate, script self-tests), `./gradlew buildPlugin`, JCEF e2e (`./gradlew test -Pe2e`, needs display). Coverage exclusions are documented: core `src/handlers/types.ts` (type-only) and IDE-glue classes in `build.gradle.kts` Kover config; `hosts/vscode` vitest config excludes `extension.ts`/`host.ts` (flagged as a low by the auditor).

## Confirmed / verified findings

1. **HIGH (still open, since 2026-11-24) — shell substitution inside double quotes not flagged.** `modules/permissions/src/shell.ts:58` — `inDouble` only handles `\` escapes and the closing quote; `isSubshell` (`$(` / backtick) is checked only in `inPlain` (line 85). So `echo "$(id)"` parses as `["echo"]`, bypassing every `splitShellPrograms` consumer (grant auto-approve at `modules/permissions/src/grants.ts:46`, read-only policy at `modules/tools/src/policy.ts:96`). Re-verified by reading the control flow this pass; the Nov-24 report had it executed via temp vitest (`docs/health_reports/2026-11-24-security.md:9`). Fix: return fatal from `inDouble` on `isSubshell`, mirroring `inPlain`.
2. **MED — ADF link mark renders the wrong href.** `modules/atlassian/src/adf.ts:17` — link mark is rendered with `attrText(n, "href")` on the *text* node (which never carries `href`), falling back to `m.attrs?.href`; when the mark has no attrs the URL renders empty (`[text]()`). Verified by read; live ADF shape untested.
3. **MED — stale `qualified` shape cast in role form.** `packages/webview/src/rolesSection.tsx:16` — `modelCaps` cast from `Record<string, unknown>` to a local `ModelCapsView` whose `qualified: {passed, version}` matches no other typed shape in the repo (`SetupProbeItem` uses `{agent, function, detail}`); if the runtime shape differs, the form silently offers zero agent candidates. Unverified hypothesis — needs the core producer of `channel.modelCaps` checked.
4. **Low (verified, unremoved listeners) — sidecar RPC.** `packages/sidecar/src/host.ts:58` registers a `link.onNotification` handler per spawned process and never removes it (handler list grows for the lifetime of the sidecar); `packages/sidecar/src/rpc.ts:31` — `notificationHandlers` is never cleared on `close()`.
5. **Low (verified) — MessageItem dead parameter.** `packages/webview/src/MessageItem.tsx:55` — `filesChangedBlock` accepts `baseline` but never uses it; the per-file diff affordance is unreachable.
6. **Low (verified) — dead code:** `atlassianErrorMessage` (`modules/atlassian/src/types.ts:120`, 0 consumers), `requireJql` (`modules/atlassian/src/jira.ts:200`, only tests consume it), `CHANNEL_MARKER_RE` (`modules/toolcall-format/src/callAttr.ts:3`), `isExternalPreview` (`modules/permissions/src/preview.ts:10`, 0 executions in coverage), `imgBytesToB64` re-export (`modules/session/src/history.ts`), no-op `core.ctx()` calls in `packages/core/src/handlers/integrations.ts:129,150,152`.
7. **Low (verified) — setup wizard escalation doc/code mismatch.** `modules/setup/src/settingsEscalation.ts:24` — comment says `{}` clears a previous pin, but an empty `onLoopGuard` patch leaves the saved pin in place.
8. **Low (verified) — JetBrains:** `Link.kt:139` reads the input stream char-by-char (16 MB max line); `NodeFetcher.kt:133` holds the archive fully in memory (~300 MB peak at the 150 MB cap) and uses `SecureRandom.generateSeed` for the temp-dir suffix; `WebviewRouter.kt:174` `routeSync` carries ~15 literal when-cases.
9. **Low (verified) — VS Code host:** `extension.ts:76` CSP nonce derived from `Date.now()` (vs SecureRandom on the JetBrains side); `host.ts:136` `readLines` swallows all read errors as empty.

## Unverified hypotheses (not defects until proven)

- `modules/engines/src/claudeCode.ts:208` — if `startMcp` throws after spawn succeeds, the CLI child is orphaned (static trace; no runtime repro).
- `modules/permissions/src/shell.ts` bypass — consumer impact proven by control flow, but this pass's execution was not re-run; add regression tests for `$()`/backticks in double quotes.
- `modules/atlassian/src/credentials.ts:144` — captured client keeps working after disconnect (credential flips mid-call) instead of failing fast.
- `modules/business-policy/src/secretScan.ts:89` — unterminated private-key block redacts to EOF.
- `packages/webview/src/composerController.ts:88` — `f.text.startsWith("/") ? \`/${f.text}\` : f.text` double-prefixes a slash when steered text fails and is queued. **Reachability assessed unlikely this pass:** known slash commands never enter the steer path (`composerController.ts:39` routes them straight to `enqueue`), so only an unknown `/…` text that also fails steering reaches it; if reached, the queued item would be `//plan`. Treated as latent, not a confirmed bug.
- `modules/session/src/policyGate.ts:12` — process-wide `continued` Set, never pruned on session drop (one 'Continue' answer remembered for the life of the process).
- `packages/webview/src/state.ts` (328 LOC, 49 methods) is the largest webview god-object candidate; `stateReplies.ts:105` keeps a legacy qualify counter alongside the new latch.

## Dismissed

- `scripts/check-functions.mjs:116` `root = join(fileURLToPath(...), "../..")` without `dirname` — auditor flagged as a bug, but `pnpm check:functions` passed in the gate run this pass, so resolution works on this platform; at most a style inconsistency with sibling scripts.

## Trend vs 2026-12-07 report

- Fixed since Dec-07: the assignment-value shell bypass (`FOO="a ls" rm …`) now parses correctly (shell.ts:129-159, pinned by test).
- Still open: finding 1 (quoted-substitution bypass).
- New: findings 2–9 above; no regressions against prior baseline evidence.

**Merged report artifact:** `.stewart/reports/health-run-1.md`
