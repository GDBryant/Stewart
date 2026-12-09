Scope: project · Mode: issues · Checked: 392 files / 35470 LOC · Not checked: 0
Overall: 9.6/10 (Green)
Coverage: complete (392/392 scopes)
Measured (lexical scan, approximate): 392 files / 35470 LOC · functions 3418 · branches >10: 48, >15: 22 · fn lines >60: 1, >120: 1 · nesting >=4: 7, >=5: 2 · files >500 lines: 1, >1000: 0 · suppressions: 5 · not measured: 0
Project checks:
- unit tests + coverage: denied — `cd hosts/vscode && ./node_modules/.bin/vitest run --coverage` — test runner writes caches; not permitted for the read-only auditor role. Suite files (test/*.test.ts) exist for routes, messageDispatcher, procRun, host, diffContent; coverage result itself unverified.
- typecheck: not run — `cd hosts/vscode && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — tsc --noEmit may write incremental/tsserver state; not run to respect read-only role. Test imports resolve consistently (routes.test.ts uses mocked node:fs/promises access; host.test.ts uses vscode.stub).
- layer boundaries: not run — `pnpm check:layers` — RunTerminal is unavailable in the read-only auditor role
- file-size / boundary ratchet: not run — `pnpm check:boundaries` — read-only; cannot confirm whether tools.ts (663 LOC) has a softAllow entry
- per-function limits: not run — `pnpm check:functions` — read-only; CodeMetrics lexical scan shows max fn 39 lines / 9 branches / depth 3, within AGENTS.md caps
- typecheck: not run — `pnpm -r typecheck` — read-only
- unit tests: not run — `pnpm -r test` — read-only
- coverage: not run — `pnpm test:coverage` — RunTerminal denied; per-file branch data from checked-in coverage artifacts shows some branches in scope files uncovered (e.g. packages/webview/src/composerController.ts steer-failure branches, packages/webview/src/ChatView.tsx plan-card revert branches)
- dependency cycles: not run — `pnpm check:cycles` — read-only
- doc sync: not run — `pnpm check:docs` — read-only
- IDE typecheck diagnostics (tsc): pass — `GetProblems modules/channels/src, modules/code-health/src` — no problems reported for either source directory
- package typecheck: denied — `modules/channels/node_modules/.bin/tsc -p modules/channels/tsconfig.json --composite false --noEmit` — read-only auditor role refused the shell command; no cause observed beyond the denial
- package tests: not run — `pnpm -r test` — shell execution of the test gate was not permitted to the auditor role; no failure observed
- unit tests (vitest): denied — `cd modules/<name> && ./node_modules/.bin/vitest run` — Test runner writes caches and is not permitted for the read-only auditor role; checked-in coverage reports (modules/code-health/coverage/coverage-final.json, modules/config/coverage/coverage-final.json) show both modules' functions exercised
- behavioral probe of maskBrace/maskIndent edge cases: denied — `node -e "..." (ad-hoc execution)` — Ad-hoc node execution denied to read-only role; related findings marked unverified
- CodeMetrics lexical scan: pass — `CodeMetrics on the 8 scoped files` — 540 LOC total; 0 branches >10, 0 functions >60 lines, 0 nesting >=4, 0 suppressions; largest unit: claudeLines.ts 126 LOC, 8 branches, depth 1
- consumer/dead-symbol search: pass — `Search for policyOn, resultText, observeSystem, contextEvent, interruptLine, controlError, scratchScript, WriteFile` — all exported symbols of the 8 files are consumed (claudeCode.ts lines 11-14, 152, 250, 272; claudePolicy consumers verified); scratchScript is file-private and reached from record()
- typecheck (modules/engines): denied — `./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal not allowed for the read-only auditor role
- code-metrics (complexity/size/nesting/suppressions): pass — `CodeMetrics on the 8 scoped files` — 539 LOC total; no function >60 lines (max 26), no branches >10 (max 9), max depth 2, 0 suppressions, no file >500 lines
- dead-code / consumer trace: pass — `Search for sniffImage, base64ToBytes, DEBUG_LINE_RE; ReadFile on barrels and consumers` — all exports resolved to real consumers: modules/context/src/api.ts re-exports sniffImage/base64ToBytes consumed by modules/context/src/images.ts and modules/session/src/history.ts; DEBUG_LINE_RE used in modules/diagnostics/test/debug.test.ts
- redact() behavior probe: denied — `node -e / node -p with the redact regex` — not allowed for read-only role auditor; fell back to test expectations in modules/diagnostics/test/debug.test.ts
- engines test suite: denied — `cd modules/engines && ./node_modules/.bin/vitest run` — test runners write caches: delegate to tester; scoring based on source + coverage artifacts instead
- typecheck: not run — `./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit (per package)` — not attempted; no diagnostics observed in the read code
- kernel typecheck: denied — `cd modules/kernel && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal refused for read-only auditor role; IDE diagnostics (GetProblems) report no problems on all 7 kernel files
- kernel tests: denied — `cd modules/kernel && ./node_modules/.bin/vitest run` — test runners write caches; read-only role denies execution; delegate to tester
- interaction tests: denied — `cd modules/interaction && ./node_modules/.bin/vitest run --config vitest.config.ts` — test runners write caches; read-only role denies execution; delegate to tester
- engines unit tests: denied — `cd modules/engines && ./node_modules/.bin/vitest run` — test runner writes caches; read-only auditor role cannot execute; delegate to tester
- interaction unit tests: denied — `cd modules/interaction && ./node_modules/.bin/vitest run` — test runner writes caches; read-only auditor role cannot execute; delegate to tester
- engines typecheck: denied — `cd modules/engines && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — tsc execution not permitted in read-only role; IDE diagnostics for modules/engines/src show no problems
- interaction typecheck: denied — `cd modules/interaction && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — tsc execution not permitted in read-only role; IDE diagnostics for modules/interaction/src show no problems
- IDE diagnostics (both src dirs): pass — `GetProblems` — no problems reported in modules/engines/src or modules/interaction/src
- CodeMetrics lexical scan: pass — `CodeMetrics (8 files)` — 8 files / 476 LOC; 66 functions; 0 branches >10, 0 fn >60 lines, max nesting 2, 0 suppressions.
- IDE diagnostics (GetProblems): pass — `GetProblems modules/kernel, modules/ledger` — No problems reported in either module, including modules/kernel/src/shellEnv.ts:34 (definite-assignment pattern).
- Typecheck: denied — `tsc -p modules/kernel/tsconfig.json --composite false --noEmit ; tsc -p modules/ledger/tsconfig.json --composite false --noEmit` — RunTerminal is not permitted in the read-only auditor role; IDE diagnostics used as partial substitute.
- Tests: not run — `vitest run (modules/kernel, modules/ledger)` — No test gate available to this read-only role; test files exist (e.g. modules/kernel/test/wire.test.ts) but were not executed.
- Consumer cross-check (dead symbol / contract): pass — `Search 'stripImages' repo-wide + ReadFile modules/kernel/src/ports.ts` — wire.ts stripImages is consumed by modules/channels/src/registry.ts:127 and exported via modules/kernel/src/api.ts; ledger api.ts re-exports match ledger.ts exports; testing.ts fakes align with HostPort in modules/kernel/src/ports.ts.
- vitest run compact/compactTrim/diffArgs/healthJobs suites: denied — `cd modules/session && ./node_modules/.bin/vitest run test/compact.test.ts test/compactTrim.test.ts test/diffArgs.test.ts test/healthJobs.test.ts` — test runner rejected for read-only auditor role (caches written); test-backed behaviors in compact.ts, compactTrim.ts, diffArgs.ts, healthJobs.ts therefore unverified by execution
- typecheck (@stewart/setup): denied — `cd modules/setup && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal denied for the read-only auditor role; no compiler run. Fallback: GetProblems on modules/setup returned no diagnostics (IDE analysis).
- unit tests (@stewart/setup): denied — `cd modules/setup && ./node_modules/.bin/vitest run` — RunTerminal denied for the read-only auditor role. A pre-existing coverage snapshot (modules/setup/coverage/) exists but is not verifiable as current.
- package tests: denied — `cd modules/setup && vitest run` — read-only auditor role: test runners write caches; delegate to tester. Consequence: behavioral findings labeled verified rely on direct code reading only
- package typecheck: not run — `cd modules/setup && tsc -p tsconfig.json --composite false --noEmit` — no compile errors hypothesized; not executed because it may write incremental build state. No IDE diagnostics were consulted for these files (no GetProblems run in this session, so type-level issues are not attested either way)
- exported-symbol consumers (dead-code scan): pass — `Search repo-wide for reprobeWindow|needsLargeProbe, meetsHardRequirements|hardRequirementRefusal|proposeSecondary|scoreAssignments, detectIdChange|cascadeRemoval|repointRename` — every export in the 8 files is re-exported from modules/setup/src/api.ts and/or consumed by in-module code and test files; no dead exports found
- complexity/size gates (CodeMetrics): pass — `CodeMetrics on the 8 files` — 8 files / 993 LOC; max 9 branches per fn (limit 10), max 30 fn lines (limit 40 per check:functions), max nesting depth 3 (limit 3), 0 suppressions, no file >500 lines
- typecheck (modules/slash tsc --noEmit): denied — `./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — terminal execution not allowed for read-only auditor role; substituted with IDE diagnostics (GetProblems on modules/slash and modules/setup/vitest.config.ts: no problems)
- unit tests (modules/slash vitest run): denied — `./node_modules/.bin/vitest run` — test runner writes caches, rejected for read-only role; stale coverage-final.json and test/parse.test.ts, test/registry.test.ts, test/run.test.ts exist and exercise parseSlash, slashPlainText, createRegistry, createSlashRegistry, runSlash, ensureInitFiles
- committed coverage present: pass — `search modules/*/coverage for coverage-final.json` — committed HTML + final JSON coverage exists for both modules (modules/slash/coverage, modules/tasks/coverage) and shows the audited functions executing
- typecheck modules/tasks: denied — `cd modules/tasks && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal denied for read-only auditor role; IDE GetProblems on modules/tasks/src reports no diagnostics
- typecheck modules/toolcall-format: denied — `cd modules/toolcall-format && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal denied for read-only auditor role; IDE GetProblems on modules/toolcall-format/src/api.ts reports no diagnostics
- tests modules/tasks: denied — `cd modules/tasks && ./node_modules/.bin/vitest run` — test runners write caches; RunTerminal denied to auditor role
- coverage modules/tasks: denied — `cd modules/tasks && ./node_modules/.bin/vitest run --coverage` — not run; checked-in modules/tasks/coverage/coverage-final.json read directly and all 8 scope files show statement/function coverage 100% and branch coverage >= 87.5%, satisfying the 90 lines / 80 branches thresholds in modules/tasks/vitest.config.ts
- tests modules/toolcall-format: denied — `cd modules/toolcall-format && ./node_modules/.bin/vitest run --passWithNoTests` — RunTerminal denied to auditor role; modules/toolcall-format/package.json declares --passWithNoTests and no test files were found in the module, so the suite is expected to pass vacuously
- CodeMetrics (8 scope files): pass — `CodeMetrics on modules/toolcall-format/src/{callAttr,jsonRepair,repairNative,shimParser,tagParsers,types}.ts, modules/toolcall-format/vitest.config.ts, modules/tools/src/aliases.ts` — 8 files / 990 LOC, 52 functions; max branches 9, max fn lines 35, max depth 3; no files >500 LOC, no suppressions
- consumer read (parseToolCalls): pass — `Search for imports of @stewart/toolcall-format` — used by modules/engines/src/nativeLoop.ts and packages/core (tools/toolLoop)
- consumer read (TOOL_ALIASES): pass — `Search for TOOL_ALIASES references` — re-exported from modules/tools/src/api.ts; docs/FAKE_TOOL_CALL_BUILD_SPEC.md documents the re-export contract
- lexical metrics (CodeMetrics): pass — `CodeMetrics on the 8 scope files` — 832 LOC, 73 functions; max branches 9, max fn lines 32, max depth 2, 0 suppressions; no file >500 lines
- IDE type diagnostics: pass — `GetProblems packages/core/src` — no problems reported for the package or for packages/core/src/index.ts specifically
- symbol wiring (dead-code search): pass — `Search for handleSlashList / createProbeLoop / catalogFilled / CATALOG_UPDATED` — all scope-file exports are consumed: slash.list handler in core.ts:206, probeLoop in core.ts:69, catalogFilled used only in util.ts:76-100, CATALOG_UPDATED defined in @stewart/catalog (dist verified)
- pnpm -r typecheck: not run — `pnpm -r typecheck` — RunTerminal is not available in the read-only auditor role; IDE diagnostics used as partial substitute
- pnpm -r test: not run — `pnpm -r test` — RunTerminal not available in this role; existing coverage artifacts (packages/core/coverage/) show handlers/slash.ts exercised but no test runs were observed in this session
- cross-module duplicate star-export scan for packages/core/src/index.ts: not run — `manual export-name scan of the 14 re-exported module index files` — would require reading all module index files or running tsc; current build state is clean per IDE diagnostics, so no verified conflict
- fixture tests (node:test): not run — `cd packages/evals/fixture/base && node --test` — Terminal execution is unavailable in the read-only auditor role; fixture behavior verified by reading the source and its test files instead
- core coverage gate: not run — `cd packages/core && pnpm test:coverage` — Terminal execution unavailable; vitest.config.ts thresholds (90 lines / 80 branches) read and confirmed consistent with the repo policy in AGENTS.md
- CodeMetrics lexical scan (all 8 files): pass — `CodeMetrics on the 8 declared files` — 906 LOC; max 8 branches/function, 19 fn lines, depth 2; no file >500 lines, no suppressions
- IDE diagnostics: pass — `GetProblems packages/evals/src` — no problems reported for the package
- Unit tests for the swebench modules: not run — `pnpm -r test (packages/evals: vitest run test/swebench/*.test.ts)` — test runner writes caches and was not permitted for the read-only auditor role; suite contents (grade.test.ts, logParsers.test.ts, instances.test.ts, run.test.ts, main.test.ts, report.test.ts) were read instead and assert the same behaviors cited here
- typecheck: not run — `packages/webview/node_modules/.bin/tsc -p packages/webview/tsconfig.json --composite false --noEmit` — RunTerminal denied for the read-only auditor role; GetProblems (IDE diagnostics) on packages/webview/src returned no problems instead
- tests: denied — `cd packages/webview && ./node_modules/.bin/vitest run` — RunTerminal is not allowed for the read-only auditor role; webview test suite not executed (test files for plan, slashMenuModel, stateReplies, steer exist and were inventoried only)
- typecheck: denied — `cd packages/webview && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal is not allowed for the read-only auditor role; typecheck not executed
- dead-symbol search: pass — `Search 'settledPlan' and 'slashMenu' in packages/webview/src` — settledPlan unused in stateHandlers.ts (verified); all slashMenuModel exports consumed by Composer.tsx and covered by slashMenuModel.test.ts
- producer-consumer trace: pass — `Read runFinished.ts, segments.ts, outbox.ts, composerController.ts, Composer.tsx` — StoreHandlers/StoreReplies host callbacks all resolve to real Store methods; run.finished safety net and outbox pump/timeout paths are consistent with state fields in stateTypes.ts
- check:docs (doc/version drift gate): denied — `node scripts/check-docs.mjs` — RunTerminal denied for read-only auditor role; script read in full, pure checkDocs is unit-tested in scripts/check-docs.test.mjs (test not executed)
- check:boundaries (size/layer/forbidden gate): denied — `node scripts/check-boundaries.mjs` — RunTerminal denied for read-only auditor role; read the script and inputs (scripts/boundaries.json, scripts/boundaries.baseline.json: 1 known size violation modules/atlassian/src/tools.ts, 4 softAllow entries; declared scope files all far under 300 lines, so none is a size finding)
- check:functions (per-function limits gate): denied — `node scripts/check-functions.mjs` — RunTerminal denied for read-only auditor role; read the script, limits (scripts/functions.json: lines 40, complexity 10, depth 3, params 4) and baseline (empty {}); CodeMetrics lexical scan of all 8 scope files shows no function over 40 lines, no branch count > limits except check-functions main() at 15 lexical branches (40 lines) which is a flat flag dispatch
- check:tsrefs: pass — `node scripts/sync-tsrefs.mjs --check` — all tsconfig references in sync
- check:layers: pass — `node scripts/check-layers.mjs` — 21 modules ok
- check:boundaries: pass — `node scripts/check-boundaries.mjs` — 1 known violation, 0 new; 3 soft-size warnings all softAllow-listed
- check:cycles: pass — `depcruise modules/*/src packages/*/src --config .dependency-cruiser.cjs` — no dependency violations (324 modules, 783 deps)
- check:docs: pass — `node scripts/check-docs.mjs` — ok v3.2.4, 21 modules
- check:functions: pass — `node scripts/check-functions.mjs` — function limits ok, 0 baselined offenders
- typecheck: pass — `pnpm -r typecheck (per-pkg tsc --noEmit)` — all 27 packages EXIT=0
- test:coverage: pass — `pnpm -r test:coverage (per-pkg vitest run --coverage)` — all 27 packages pass lines>=90/branch>=80; all tests pass
- test:scripts: pass — `node --test scripts/*.test.mjs` — 48/48 pass, 0 fail
- build: pass — `pnpm -r build` — all packages incl. sidecar bundle + vscode extension build
- gradle test koverVerify: pass — `./gradlew test koverVerify` — BUILD SUCCESSFUL; koverVerify ran
- gradle e2e (-Pe2e): pass — `./gradlew test -Pe2e` — BUILD SUCCESSFUL; WebviewE2ETest 3 tests PASSED (X display :0 available)
modules/atlassian/src/tools.ts	663	7.9/10 Yellow
packages/webview/src/state.ts	327	9.7/10 Green
modules/setup/src/probe.ts	308	9.4/10 Yellow
packages/protocol/src/index.ts	307	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartProjectService.kt	299	9.2/10 Yellow
modules/toolcall-format/src/shimParser.ts	290	9.4/10 Yellow
modules/engines/src/claudeCode.ts	289	9.7/10 Green
modules/session/src/compact.ts	287	10/10 Green
modules/session/src/child.ts	286	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt	279	8.7/10 Yellow
packages/webview/src/Composer.tsx	277	9.5/10 Green
packages/webview/src/stateHandlers.ts	274	8.8/10 Green
modules/tools/src/types.ts	272	10/10 Green
packages/core/src/handlers/setup.ts	272	9.7/10 Green
modules/code-health/src/types.ts	267	9.5/10 Green
modules/session/src/session.ts	266	9/10 Yellow
modules/tasks/src/checks.ts	262	10/10 Green
modules/session/src/taskRun.ts	261	9.4/10 Green
modules/setup/src/recommend.ts	261	9.4/10 Yellow
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewRouter.kt	257	10/10 Green
modules/channels/src/registry.ts	257	9.7/10 Green
modules/setup/src/session.ts	256	9.6/10 Green
packages/webview/src/bridge.ts	253	9.5/10 Green
packages/core/src/core.ts	249	10/10 Green
packages/webview/src/markdown.tsx	241	9.7/10 Green
modules/session/src/history.ts	240	9.7/10 Green
modules/setup/src/modelSync.ts	236	9.7/10 Green
modules/channels/src/openai.ts	235	10/10 Green
modules/session/src/plan.ts	233	9.4/10 Yellow
packages/webview/src/rolesSection.tsx	232	9.4/10 Yellow
packages/core/src/handlers/models.ts	227	9.2/10 Yellow
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/WorkspaceFiles.kt	224	9/10 Yellow
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarSupervisor.kt	224	9.4/10 Yellow
modules/engines/src/nativeModel.ts	223	10/10 Green
hosts/vscode/src/host.ts	222	9.2/10 Yellow
packages/webview/src/SettingsView.tsx	220	9.4/10 Yellow
packages/webview/src/stateReplies.ts	219	9.1/10 Green
modules/atlassian/src/client.ts	211	9.7/10 Green
modules/toolcall-format/src/jsonRepair.ts	211	9.7/10 Green
packages/webview/src/items.tsx	211	9.5/10 Green
modules/channels/src/ollama.ts	205	9.7/10 Green
modules/atlassian/src/jira.ts	204	8.7/10 Yellow
packages/core/src/handlers/config.ts	203	9.2/10 Yellow
modules/business-policy/src/secretScan.ts	199	10/10 Green
modules/toolcall-format/src/tagParsers.ts	198	9.7/10 Green
packages/webview/src/SetupWizardResult.tsx	198	9.4/10 Yellow
modules/code-health/src/scanFunctions.ts	197	9.5/10 Green
modules/engines/src/nativeLoop.ts	197	10/10 Green
modules/tools/src/fsWrite.ts	196	9.7/10 Green
packages/evals/src/tasks.ts	195	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/rpc/Link.kt	193	9.2/10 Yellow
modules/tasks/src/citeChecks.ts	193	9.5/10 Green
modules/setup/src/smoke.ts	190	9.7/10 Green
packages/webview/src/ChatView.tsx	190	9.2/10 Yellow
packages/webview/src/stateTypes.ts	189	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt	185	9.4/10 Yellow
packages/webview/src/MessageItem.tsx	185	9.7/10 Green
modules/tasks/src/changes.ts	184	9.7/10 Green
modules/engines/src/nativeToolExec.ts	182	10/10 Green
modules/roles-skills/src/defaults/roles.ts	177	9.2/10 Yellow
modules/config/src/schema.ts	176	9.8/10 Green
modules/kernel/src/testing.ts	175	10/10 Green
modules/channels/src/stream.ts	174	10/10 Green
modules/tools/src/fsRead.ts	171	9.7/10 Green
packages/webview/src/agentExtra.tsx	171	9.5/10 Green
modules/setup/src/bench.ts	166	9.2/10 Yellow
modules/channels/src/claude/nodeSpawn.ts	163	10/10 Green
modules/interaction/src/interaction.ts	163	10/10 Green
modules/tools/src/projectPaths.ts	163	10/10 Green
modules/atlassian/src/credentials.ts	162	9.7/10 Green
packages/evals/src/kit.ts	162	9.5/10 Green
packages/evals/src/swebench/logParsers.ts	162	10/10 Green
modules/permissions/src/shell.ts	160	9.7/10 Green
modules/setup/src/assign.ts	160	9.4/10 Yellow
packages/evals/src/runner.ts	159	9.5/10 Green
packages/core/src/handlers/integrations.ts	156	9.2/10 Yellow
scripts/check-functions.mjs	156	10/10 Green
modules/code-health/src/scan.ts	155	9.5/10 Green
packages/core/src/handlers/setupProbe.ts	155	10/10 Green
hosts/vscode/src/extension.ts	154	8.7/10 Yellow
modules/session/src/sessionTurn.ts	154	8.7/10 Yellow
packages/webview/src/wizardStep2Discover.tsx	153	10/10 Green
modules/channels/src/claude/adapter.ts	152	9.7/10 Green
packages/evals/src/swebench/run.ts	151	10/10 Green
packages/webview/src/SetupWizardViews.tsx	150	10/10 Green
modules/session/src/turnState.ts	148	9.7/10 Green
modules/roles-skills/src/defaults/skills.ts	147	10/10 Green
modules/atlassian/src/confluence.ts	144	9.4/10 Yellow
modules/setup/src/setupContext.ts	144	10/10 Green
modules/engines/src/mcp.ts	143	10/10 Green
modules/tools/src/policy.ts	143	9.4/10 Yellow
modules/toolcall-format/src/callAttr.ts	143	9.7/10 Green
modules/setup/src/assignScore.ts	142	9.4/10 Yellow
packages/webview/src/wizardDerived.ts	142	9.7/10 Green
modules/atlassian/src/storage-xml.ts	140	8.4/10 Yellow
hosts/vscode/webview/webview.js	138	10/10 Green
packages/webview/src/composerController.ts	134	9.7/10 Green
scripts/analyze-debug-log.mjs	133	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/StewartPanel.kt	132	9.7/10 Green
modules/atlassian/src/storage.ts	132	8.7/10 Yellow
packages/core/src/handlers/util.ts	132	10/10 Green
modules/atlassian/src/adf-md.ts	131	9.7/10 Green
modules/kernel/src/ports.ts	131	10/10 Green
modules/setup/src/draftChannels.ts	131	9.7/10 Green
packages/webview/src/wizardStep1Parts.tsx	130	10/10 Green
modules/channels/src/service.ts	128	10/10 Green
hosts/vscode/src/routes.ts	126	9.7/10 Green
modules/engines/src/claudeLines.ts	126	10/10 Green
modules/setup/src/conformanceShared.ts	126	9.7/10 Green
modules/ledger/src/ledger.ts	125	9.7/10 Green
modules/setup/src/conformanceClaude.ts	124	9.7/10 Green
modules/setup/src/probeTypes.ts	123	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt	122	9.4/10 Yellow
modules/atlassian/src/types.ts	122	9.4/10 Yellow
modules/roles-skills/src/chain.ts	122	10/10 Green
packages/evals/src/qualify.ts	122	9.5/10 Green
packages/evals/src/nodeHost.ts	120	9.7/10 Green
modules/engines/src/claudeComplete.ts	119	9.7/10 Green
packages/sidecar/src/host.ts	117	9.4/10 Green
packages/sidecar/src/rpc.ts	117	9.4/10 Green
modules/roles-skills/src/skills.ts	116	10/10 Green
modules/tasks/src/plan.ts	114	10/10 Green
scripts/check-boundaries.mjs	114	10/10 Green
modules/config/src/loader.ts	113	9.5/10 Green
modules/permissions/src/permissions.ts	112	9.7/10 Green
packages/core/src/handlers/qualify.ts	112	10/10 Green
packages/sidecar/src/debugSink.ts	112	9.7/10 Green
modules/atlassian/src/adf.ts	110	9.7/10 Green
modules/setup/src/rank.ts	110	9.7/10 Green
packages/webview/src/outbox.ts	110	9.7/10 Green
packages/webview/src/fields.tsx	106	9.7/10 Green
packages/webview/src/RoleEditorForm.tsx	106	9.7/10 Green
modules/setup/src/conformance.ts	104	9.7/10 Green
packages/evals/src/swebench/docker.ts	104	9.7/10 Green
packages/webview/src/integrationsSection.tsx	104	9.4/10 Yellow
packages/core/src/handlers/chat.ts	103	9.5/10 Green
modules/business-policy/src/project.ts	102	9.5/10 Green
packages/webview/src/skillsSection.tsx	102	9.7/10 Green
packages/evals/src/swebench/main.ts	101	9.5/10 Green
modules/tasks/src/changesManifest.ts	100	10/10 Green
modules/slash/src/commands/init.ts	99	9.7/10 Green
modules/atlassian/src/createmeta.ts	98	10/10 Green
modules/kernel/src/procStart.ts	97	10/10 Green
modules/session/src/taskTypes.ts	97	10/10 Green
modules/roles-skills/src/defaults/pipelineSkills.ts	96	10/10 Green
modules/session/src/taskEvents.ts	96	9.7/10 Green
packages/webview/src/wizardStep1Channels.tsx	96	10/10 Green
modules/code-health/src/metrics.ts	95	10/10 Green
packages/webview/src/SetupWizardModel.ts	94	9.4/10 Yellow
modules/engines/src/types.ts	93	10/10 Green
modules/setup/src/cascade.ts	93	9.4/10 Yellow
modules/tasks/src/checkTypes.ts	93	10/10 Green
scripts/complexity-scan.mjs	93	9/10 Green
modules/models/src/caps.ts	92	9.4/10 Yellow
modules/tools/src/fsSearch.ts	92	10/10 Green
packages/core/src/handlers/channelProbe.ts	92	9.5/10 Green
packages/webview/src/runFinished.ts	92	9.7/10 Green
packages/webview/src/wizardApply.ts	92	10/10 Green
scripts/bundle-node.mjs	92	10/10 Green
modules/kernel/src/shellEnv.ts	91	9.7/10 Green
modules/session/src/sessionTools.ts	91	8.7/10 Yellow
packages/evals/src/main.ts	91	9.7/10 Green
packages/evals/src/swebench/grade.ts	91	10/10 Green
modules/business-policy/src/sanitize.ts	90	10/10 Green
modules/engines/src/exploreGuard.ts	90	9.7/10 Green
modules/session/src/healthJobs.ts	90	10/10 Green
modules/session/src/planDrive.ts	90	9.7/10 Green
packages/webview/src/wizardStep3Evaluator.tsx	90	10/10 Green
packages/webview/src/wizardStep4DeepThink.tsx	89	10/10 Green
modules/business-policy/src/secretKeys.ts	87	9.5/10 Green
modules/permissions/src/grants.ts	87	9.7/10 Green
modules/engines/src/claudePolicy.ts	86	9.7/10 Green
modules/setup/src/recommendPrompt.ts	85	9.7/10 Green
modules/channels/src/types.ts	83	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewResources.kt	82	10/10 Green
modules/engines/src/claudePost.ts	80	10/10 Green
modules/diagnostics/src/debug.ts	80	9.7/10 Green
scripts/sync-tsrefs.mjs	80	9.7/10 Green
modules/setup/src/probeDrain.ts	79	9.7/10 Green
modules/tools/src/process.ts	79	10/10 Green
packages/webview/src/wizardShared.ts	79	10/10 Green
modules/business-policy/src/check.ts	78	9.7/10 Green
modules/models/src/profile.ts	78	9.7/10 Green
modules/setup/src/assignTypes.ts	78	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeLocator.kt	77	9.7/10 Green
modules/context/src/mentions.ts	77	9.8/10 Green
modules/channels/src/openaiReasoning.ts	75	10/10 Green
modules/engines/src/loopGuard.ts	75	10/10 Green
modules/engines/src/functionRun.ts	75	10/10 Green
packages/core/src/handlers/configCascade.ts	75	9.5/10 Green
modules/atlassian/src/api.ts	74	10/10 Green
packages/evals/src/swebench/report.ts	74	10/10 Green
modules/kernel/src/events.ts	73	10/10 Green
modules/business-policy/src/rules/privacy.ts	72	9.7/10 Green
modules/setup/src/smokeClaude.ts	72	10/10 Green
packages/webview/src/channelExtra.tsx	72	9.5/10 Green
packages/evals/src/swebench/instances.ts	71	10/10 Green
modules/session/src/taskVerify.ts	70	9.7/10 Green
modules/session/src/planOps.ts	69	10/10 Green
packages/core/src/handlers/types.ts	69	10/10 Green
packages/sidecar/src/server.ts	69	9.7/10 Green
modules/session/src/childLimits.ts	68	10/10 Green
packages/webview/src/settingsEditor.tsx	68	9.7/10 Green
scripts/check-layers.mjs	68	10/10 Green
modules/business-policy/src/secretRender.ts	67	10/10 Green
modules/channels/src/claude/claudeProbe.ts	67	9.7/10 Green
modules/tools/src/codeMetrics.ts	67	10/10 Green
packages/core/src/probeLoop.ts	66	10/10 Green
scripts/run-vitest.mjs	66	9.7/10 Green
packages/webview/src/wizardDeepThink.ts	64	9.7/10 Green
modules/session/src/functionTask.ts	63	10/10 Green
modules/tools/src/media.ts	63	9.7/10 Green
packages/evals/src/results.ts	61	10/10 Green
packages/evals/src/workspace.ts	61	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/Diagnostics.kt	60	9.7/10 Green
modules/setup/src/sessionTypes.ts	60	10/10 Green
modules/engines/src/policyNotice.ts	59	10/10 Green
modules/engines/src/readGuard.ts	59	10/10 Green
modules/catalog/src/catalog.ts	56	10/10 Green
modules/tasks/src/commandChecks.ts	56	9.5/10 Green
modules/atlassian/src/format.ts	55	9.5/10 Green
modules/config/src/userDir.ts	54	9.7/10 Green
modules/roles-skills/src/distinct.ts	53	9.7/10 Green
packages/core/src/handlers/modelsCaps.ts	53	9.5/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/SidecarWiring.kt	52	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/UserConfigDir.kt	51	9.7/10 Green
modules/roles-skills/src/roleWindow.ts	51	10/10 Green
modules/session/src/policyGate.ts	50	9.7/10 Green
modules/tasks/src/healthContract.ts	50	10/10 Green
modules/tools/src/healthBatches.ts	50	9.7/10 Green
modules/tools/src/textScan.ts	50	10/10 Green
modules/tools/src/aliases.ts	50	10/10 Green
modules/toolcall-format/src/repairNative.ts	48	10/10 Green
modules/toolcall-format/src/types.ts	48	10/10 Green
packages/webview/src/segments.ts	48	9.7/10 Green
modules/session/src/citeRepair.ts	47	10/10 Green
modules/tasks/src/citeResolve.ts	47	9.7/10 Green
packages/webview/src/ctxEdit.ts	47	10/10 Green
packages/webview/src/security.ts	47	10/10 Green
modules/config/src/store.ts	46	9.7/10 Green
modules/engines/src/reasoningPolicy.ts	46	10/10 Green
modules/tasks/src/changesTypes.ts	46	10/10 Green
scripts/sync-version.mjs	46	10/10 Green
modules/business-policy/src/types.ts	45	10/10 Green
modules/session/src/policyScreen.ts	45	10/10 Green
scripts/check-docs.mjs	45	10/10 Green
modules/kernel/src/wire.ts	44	10/10 Green
modules/session/src/lead.ts	44	10/10 Green
modules/session/src/persist.ts	44	9.7/10 Green
hosts/vscode/src/procRun.ts	42	9.7/10 Green
modules/context/src/images.ts	42	9.6/10 Green
modules/session/src/compactTrim.ts	42	10/10 Green
scripts/gen-update-feed.mjs	42	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/ThemeCss.kt	41	10/10 Green
modules/engines/src/claudeContext.ts	41	10/10 Green
modules/roles-skills/src/roles.ts	41	8.5/10 Yellow
packages/core/src/handlers/modelsReprobe.ts	41	9.5/10 Green
modules/channels/src/semaphore.ts	40	10/10 Green
packages/webview/src/securitySection.tsx	40	9.7/10 Green
modules/engines/src/outputCap.ts	39	10/10 Green
modules/engines/src/nativeMessages.ts	38	10/10 Green
packages/webview/src/channelSecurity.tsx	38	9.5/10 Green
modules/channels/src/transient.ts	37	10/10 Green
modules/tools/src/toolBase.ts	36	10/10 Green
scripts/rewrite-imports.mjs	36	9/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/AddSelectionToChatAction.kt	35	9.7/10 Green
modules/config/src/roleMigrate.ts	35	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartToolWindowFactory.kt	34	10/10 Green
modules/context/src/sniff.ts	34	10/10 Green
modules/kernel/src/result.ts	34	10/10 Green
modules/session/src/sessionTypes.ts	34	10/10 Green
modules/engines/src/fakeCall.ts	33	10/10 Green
modules/roles-skills/src/activeLead.ts	33	10/10 Green
modules/session/src/divert.ts	33	10/10 Green
modules/session/src/runEvents.ts	33	10/10 Green
modules/slash/src/types.ts	33	10/10 Green
modules/tools/src/builtins.ts	32	10/10 Green
packages/evals/src/configStore.ts	32	10/10 Green
modules/engines/src/nativeBudget.ts	31	10/10 Green
modules/setup/src/settingsEscalation.ts	30	9.7/10 Green
modules/context/src/projectContext.ts	29	10/10 Green
modules/slash/src/run.ts	29	10/10 Green
scripts/new-module.mjs	29	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarStartup.kt	28	10/10 Green
packages/webview/src/channelColors.tsx	28	10/10 Green
modules/session/src/usage.ts	27	9.7/10 Green
packages/webview/src/App.tsx	27	9.5/10 Green
modules/session/src/childTypes.ts	26	10/10 Green
modules/session/src/delegateArgs.ts	26	10/10 Green
modules/setup/src/api.ts	26	10/10 Green
modules/setup/src/recommendRefusals.ts	26	10/10 Green
modules/business-policy/src/secretTypes.ts	25	10/10 Green
modules/roles-skills/src/effective.ts	25	10/10 Green
packages/webview/src/SlashMenu.tsx	25	10/10 Green
modules/atlassian/src/assignee.ts	24	10/10 Green
modules/engines/src/modelRetry.ts	23	9.7/10 Green
modules/session/src/stepSave.ts	23	9.7/10 Green
packages/webview/src/SetupWizard.tsx	23	9.7/10 Green
packages/webview/src/slashMenuModel.ts	23	10/10 Green
hosts/vscode/src/diffContent.ts	22	9.4/10 Yellow
hosts/jetbrains/src/main/kotlin/com/adb/stewart/Env.kt	21	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/SecretStore.kt	21	10/10 Green
modules/kernel/src/api.ts	21	10/10 Green
modules/permissions/src/preview.ts	21	9.7/10 Green
modules/setup/src/sessionFiles.ts	21	10/10 Green
modules/session/src/changedMerge.ts	20	10/10 Green
modules/roles-skills/src/defaults/goldenPipeline.ts	19	10/10 Green
modules/slash/src/parse.ts	19	10/10 Green
packages/webview/src/Busy.tsx	19	10/10 Green
packages/webview/src/removalImpact.ts	19	10/10 Green
packages/core/src/index.ts	18	9.7/10 Green
packages/sidecar/src/main.ts	18	10/10 Green
modules/config/src/files.ts	17	10/10 Green
modules/roles-skills/src/api.ts	17	10/10 Green
modules/session/src/handover.ts	17	10/10 Green
modules/slash/src/commands/help.ts	17	10/10 Green
modules/slash/src/registry.ts	17	10/10 Green
modules/tools/src/api.ts	16	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/RestartAction.kt	15	10/10 Green
modules/business-policy/src/rules.ts	15	10/10 Green
modules/models/src/probe.ts	15	10/10 Green
modules/session/src/heavyAgent.ts	15	10/10 Green
modules/session/src/policyApprove.ts	15	10/10 Green
hosts/vscode/src/messageDispatcher.ts	14	10/10 Green
modules/channels/src/api.ts	14	10/10 Green
packages/webview/src/wizardStep0Welcome.tsx	14	10/10 Green
modules/kernel/src/mime.ts	13	10/10 Green
modules/session/src/diffArgs.ts	13	10/10 Green
modules/slash/src/commands/clear.ts	13	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/OpenChatAction.kt	12	10/10 Green
modules/business-policy/src/rules/passwords.ts	12	10/10 Green
packages/evals/fixture/base/src/duration.js	12	10/10 Green
packages/evals/fixture/last-commit/src/strings.js	11	10/10 Green
modules/engines/src/api.ts	10	10/10 Green
modules/slash/src/commands/index.ts	10	10/10 Green
packages/webview/src/index.tsx	10	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartUpdateSettingsProvider.kt	9	10/10 Green
modules/code-health/src/api.ts	9	10/10 Green
modules/engines/src/engineFor.ts	9	10/10 Green
packages/evals/fixture/base/src/cart.js	9	8/10 Yellow
modules/catalog/src/normalize.ts	8	10/10 Green
modules/config/src/api.ts	8	10/10 Green
modules/permissions/src/api.ts	8	9.7/10 Green
modules/slash/src/api.ts	8	10/10 Green
modules/tasks/src/api.ts	8	10/10 Green
packages/core/src/handlers/slash.ts	8	10/10 Green
modules/business-policy/src/api.ts	7	10/10 Green
modules/roles-skills/src/defaults/shippedSkill.ts	7	10/10 Green
packages/evals/fixture/base/src/strings.js	7	10/10 Green
hosts/vscode/vitest.config.ts	6	8.7/10 Yellow
modules/context/src/api.ts	6	10/10 Green
modules/models/src/api.ts	6	9.7/10 Green
modules/session/src/api.ts	6	10/10 Green
packages/webview/vitest.config.ts	6	10/10 Green
packages/evals/fixture/base/src/config.js	5	9/10 Green
packages/evals/fixture/base/src/index.js	5	10/10 Green
packages/evals/fixture/base/src/range.js	5	8/10 Yellow
packages/webview/src/SetupWizardSteps.tsx	5	10/10 Green
modules/catalog/src/api.ts	4	10/10 Green
modules/kernel/src/errorMessage.ts	4	10/10 Green
hosts/vscode/src/errorMessage.ts	3	10/10 Green
modules/diagnostics/src/api.ts	3	10/10 Green
modules/interaction/src/api.ts	3	10/10 Green
modules/ledger/src/api.ts	3	10/10 Green
modules/toolcall-format/src/api.ts	3	9.5/10 Green
modules/atlassian/vitest.config.ts	2	9.5/10 Green
modules/business-policy/vitest.config.ts	2	10/10 Green
modules/catalog/vitest.config.ts	2	10/10 Green
modules/channels/vitest.config.ts	2	10/10 Green
modules/config/vitest.config.ts	2	10/10 Green
modules/code-health/vitest.config.ts	2	10/10 Green
modules/context/vitest.config.ts	2	10/10 Green
modules/diagnostics/vitest.config.ts	2	10/10 Green
modules/interaction/vitest.config.ts	2	10/10 Green
modules/kernel/src/faults.ts	2	10/10 Green
modules/engines/vitest.config.ts	2	10/10 Green
modules/kernel/src/version.ts	2	10/10 Green
modules/kernel/vitest.config.ts	2	10/10 Green
modules/permissions/vitest.config.ts	2	10/10 Green
modules/ledger/vitest.config.ts	2	9.7/10 Green
modules/models/vitest.config.ts	2	9.7/10 Green
modules/roles-skills/vitest.config.ts	2	10/10 Green
modules/session/vitest.config.ts	2	10/10 Green
modules/setup/vitest.config.ts	2	10/10 Green
modules/slash/vitest.config.ts	2	10/10 Green
modules/tasks/vitest.config.ts	2	10/10 Green
modules/tools/vitest.config.ts	2	10/10 Green
modules/toolcall-format/vitest.config.ts	2	10/10 Green
packages/core/vitest.config.ts	2	10/10 Green
packages/evals/vitest.config.ts	2	10/10 Green
packages/protocol/vitest.config.ts	2	10/10 Green
packages/sidecar/vitest.config.ts	2	10/10 Green
Findings:
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt:210	duplicate archive-scan loop: identical entry-walk-and-match code for ZipInputStream and GZIP/Tar in extract() | med | verified | extract a per-format function returning the matched member's InputStream, keep one shared member-write call
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartProjectService.kt:76	ensureStarted has 11 branches / 47 lines mixing EDT latch, stale-supervisor disposal and background task setup | med | verified | split stale-supervisor disposal and the Task.Backgroundable body into private helpers
modules/atlassian/src/tools.ts:317	asymmetric error re-throw: jira_transition passes through 'Invalid transitionId' but sibling write tools re-wrap via formatAtlassianError | med | verified | unify the guard/passthrough pattern across all write tools, or document the exception
modules/atlassian/src/storage-xml.ts:14	global /g regex used with .test() inside loops — lastIndex statefulness can make results order-dependent | med | verified | drop the g flag or reset lastIndex before each test
modules/roles-skills/src/roles.ts:14	Glob-to-regex miscompiles a `**` glued to `*`: `**/*.md` becomes `.*[^/]*.md`, so `.*` crosses `/` and the pattern matches paths with no directory separator (e.g. `foo/md`), contradicting the `matchGlob` doc that `*`/`?` stay within a segment | med | verified | Tokenize the pattern so a `**` is always emitted as `(.*/)?` / `.*/` and never absorbed into an adjacent `*`; add a `matchGlob("**/*.md", "foo.md")`/`matchGlob("**/*.md", "a/b/foo.md")` test pinning the intent
modules/session/src/history.ts:114	image bytes written with non-atomic writeBinary while the session JSON around it is written atomically; a crash mid-write leaves a truncated hash-named image file that SAFE_IMAGE would happily restore on a later load | med | unverified (crash-recovery test on storeImages/restoreImages, or a code check that writeBinary is documented as atomic on both HostPort implementations (VS Code + JetBrains)) | write images via writeAtomic (base64 to a temp file, then rename) or re-verify sha256 of the file before trusting it on restore
packages/core/src/handlers/integrations.ts:92	double .env read: readAtlassianEnv reads .env at line 52, then line 92 reads .env again to re-extract the token — TOCTOU between reads; if the file changes between reads, the hasToken check (line 91) can pass while line 97 returns a different/empty value | med | verified | return the parsed token from readAtlassianEnv/envImportFrom (e.g. a `token?: string` field on EnvImport, already used at line 11) and have resolveToken consume it instead of re-reading
packages/core/src/handlers/models.ts:219	type erasure: `d.add as unknown as Record<string, unknown>[]` hides the AgentDef structure; the cast is only safe because the consumer reads just `i.id` | med | verified | widen `SyncDocs`/`applyDecisions` `addAgents` to accept AgentDef[] (verified modules/setup/src/modelSync.ts:157 does `[...docs.agents.filter(...), ...(d.addAgents ?? [])]` — id read only, a supertype), dropping the double cast
packages/webview/src/SettingsView.tsx:49	modelsForChannel reads ch.modelCaps directly, a raw read of the forbidden-pattern key that check:boundaries is configured to catch | med | verified | derive the model list from tests[chId].models and ch.extraModels (or an accessor owned by the modelCaps consumer) instead of Object.keys(ch?.modelCaps)
packages/webview/src/stateHandlers.ts:175	branch-heavy function: onPlanSettled has 20 lexical branches in 26 lines — dense multi-case plan-card merge (duplicate/stale detection, gen matching, live-vs-archived card selection) | med | verified | extract the `mine` predicate and the card-index resolution (atLive/atCard/idx) into named helpers (e.g. isOwnPlanCard, resolveSettleIndex) so each case is testable in isolation
scripts/complexity-scan.mjs:59	top-level side effects: the scan loop, file IO and console output live at module scope, so the counter logic cannot be unit-tested or reused | med | verified | extract the per-file scan into an exported function (e.g. scanFile(file) -> results) and guard the top-level loop behind an isMain check like scripts/gen-update-feed.mjs:28 does
scripts/rewrite-imports.mjs:11	import regex matches only double-quoted specifiers; single-quoted imports are silently skipped, so a run can report 'rewrote 0 files' while leaving stale imports behind | med | unverified (run the script against a fixture file containing a single-quoted import resolving to the suffix and confirm it is not rewritten) | make the quote in the from-clause quote-agnostic, e.g. from\s+["']([^""']*)["']
hosts/vscode/src/diffContent.ts:3	doc/behavior mismatch: header claims 'latest MAX kept' but line 12 evicts the oldest key (Map insertion order) and retains the newest, so it is an LRU drop-oldest, not drop-newest | low | verified | either evict the most-recent entry to match the doc, or reword the comment to 'oldest MAX-50 entries evicted'
hosts/vscode/src/diffContent.ts:18	get() matches the uri by numeric key only and ignores side/name; any stewart-diff://diff/N/... resolves to doc N (weak uri integrity) | low | verified | store the full display uri per key and require an exact match in get()
hosts/jetbrains/src/main/kotlin/com/adb/stewart/UserConfigDir.kt:47	swallowed exception in copyMissing (best-effort migration silently drops failures) | low | verified | log a debug/warn with the source path before returning
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/StewartPanel.kt:44	45-line init block with a JCEF/non-JCEF branch and three anonymous handler objects; shape smell, under the 60-line limit | low | verified | extract the JCEF setup into a private fun attachBrowser(b: JBCefBrowser)
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewRouter.kt:223	typed error-result JSON duplicated between errorResult() and the success path of dispatchControl/routeSync (chat.steer.result at line 156, chat.send.result at line 193) | low | verified | share one builder for '<type>.result' payloads with ok/error/reason fields
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewRouter.kt:213	capabilities list serialized as a hard-coded JSON string literal parsed at runtime | low | verified | build it with buildJsonArray of JsonPrimitives to avoid a parse step and keep it in one typed place
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/WorkspaceFiles.kt:149	recursive walk in list() with 4-level nesting; depth unbounded by directory tree depth (only the 20k-entry cap is bounded) | low | verified | use an explicit work stack (ArrayDeque<File>) and flatten the loop
hosts/jetbrains/src/main/kotlin/com/adb/stewart/rpc/Link.kt:143	readLine() calls sr.read() per character on the hot NDJSON read loop (16 MB lines allowed) | low | unverified (no benchmark or load test run; cost inferred from the per-char read pattern in readLoop) | batch-read a char buffer and split on newlines, accumulating into the size-limited StringBuilder
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/WorkspaceFiles.kt:105	anchor edit uses first indexOf occurrence; duplicate oldText edits the wrong location | low | verified | require unique anchors (error on >1 match) or add an occurrence index to the edit spec
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/WorkspaceFiles.kt:178	writeBinary returns an empty JsonObject when resolve(path) is a fresh non-existent file (no error, parent dirs not created for missing intermediate levels other than parentFile) | low | unverified (not traced to the TS caller to confirm whether it checks the return value; File.writeBytes semantics read directly) | validate the target or return a status field so the caller can distinguish no-op from success
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt:116	dead code: running() has no production caller, only tests | low | unverified (Repo-wide search confirmed zero non-test callers (only ProcessRegistryTest.kt and HostRequestHandlerTest.kt use it) and the sidecar in packages/sidecar/src/host.ts only references host.proc.run/killTree and proc.cancel; whether it is intended future API surface was not checked against a design doc or roadmap) | Remove running() or document it as reserved API; if kept, add a production consumer or a named public-API test
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt:91	inconsistency: cancel() uses plain destroy() while killTree() kills the process tree | low | unverified (Read-only diff of cancel vs killTree; whether the sidecar relies on single-process destroy behavior (packages/sidecar/src/host.ts line 78 uses cancel) was not traced end-to-end) | Decide one semantics: route cancel() through killTree() or document that sidecar cancels are intentionally single-process
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/AddSelectionToChatAction.kt:22	duplication: base/rel path-prefix-stripping block copied across AddSelectionToChatAction.kt, HostRequestHandler.kt and Diagnostics.kt | low | verified | Extract a shared helper (e.g. ProjectPaths.relative(basePath, abs)) in the com.adb.stewart package and call it from all three sites
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt:72	long string-dispatch when: 25 host.* branches in one function; new host methods grow the file and the switch unboundedly | low | verified | Split into per-domain sub-dispatchers (secrets, files, proc, diff, workspace) or a Map<String, handler> table; each domain is already a separate collaborator
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt:48	very long log line with 6 interpolated values (readability) | low | verified | Split into two log statements or a compact key=value string built from a map
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt:43	near-duplicate JSON accessors: str/strOrNull/nullableStr repeat the params?.jsonObject?.get(key) chain | low | verified | Add one private key lookup (params?.jsonObject?.get(key)) and derive the three variants from it
hosts/vscode/src/extension.ts:76	weak CSP nonce: String(Date.now()) is predictable and per-Webview reuse is not enforced; nonce reuse defeats the script-src nonce gate if the webview is re-shown or the panel is recreated quickly | low | verified | use crypto.getRandomValues-backed hex string per panelHtml call (e.g. 16 random bytes)
hosts/vscode/webview/webview.js:1	checked-in minified bundle (293951 bytes, Preact + app + YAML parser) is opaque; maintainability is governed by packages/webview source, not this file — flag once, excluded from hotspot metrics | low | verified | keep it out of manual edits; audit via packages/webview sources; add a build stamp/commit hash comment or CI assertion that webview.js matches a fresh build
hosts/vscode/src/routes.ts:114	fallback handler dispatches arbitrary webview-sent m.type straight to core.dispatch — any message type not in ROUTES becomes a core method call with spoofable params (projectId is overwritten, but other fields pass through) | low | unverified (not yet checked whether Core.dispatch validates/restricts method names) | reject unknown types with the generic error reply unless a whitelist of passthrough methods is kept; impact is bounded if core.dispatch itself validates methods
hosts/vscode/src/host.ts:20	non-null assertion vscode.workspace.workspaceFolders![0] in fileUri (also diff.preview at line 155); throws a raw TypeError when no workspace folder is open instead of the clear 'no workspace folder' error from wsRoot() | low | unverified (not yet checked whether core attaches a project only when workspaceFolders is non-empty) | route through wsRoot()/a shared guard so a missing workspace produces the same descriptive error
hosts/vscode/src/procRun.ts:30	killTree sends SIGKILL with no prior SIGTERM drain, and the fallback process.kill(-(child.pid ?? 0), ...) targets pid 0 (all processes in the calling session) if pid is unset on a failed spawn | low | unverified (not yet checked whether withStartRetry/withShellEnv in packages/core wrap killTree with a pid guard) | guard on child.pid before killing the process group; consider SIGTERM then SIGKILL escalation, or document the immediate-SIGKILL intent
hosts/vscode/src/extension.ts:52	watchConfig watcher refresh() has no debounce; a bulk config write (multiple files) fires several overlapping config.reload+config.get dispatches, each posting a config message | low | unverified (not yet checked whether Core's config.reload fromWatcher path coalesces or deduplicates in-flight reloads) | debounce/throttle refresh (e.g. 250 ms timer) before dispatching config.reload
hosts/vscode/vitest.config.ts:5	coverage excludes src/extension.ts and src/host.ts while thresholds demand lines 90 / branches 80; the two largest and most host-specific source files are unmeasured, so the gate does not cover them | low | verified | either extend test/vscode.stub.ts to cover the excluded paths or lower/drop the thresholds and note the exclusion in the module README
modules/atlassian/src/confluence.ts:27	misleading doc comment: the 'PUT update' block doc at 27-29 (repeated on the putPage body doc) describes the GET ?expand=version step in detail but never states it hits the v1 content endpoint; the v1-vs-v2 rationale (v2 pages GET omits space.key/body.storage) actually lives in the putPage/spaceKeyOf comments at 56-58 | low | verified | Move the endpoint choice (v1 GET /wiki/rest/api/content vs v2 PUT /wiki/api/v2/pages) into each function's own doc, or delete the stale GET paragraph from the putPage doc
modules/atlassian/src/confluence.ts:87	doc/comment mismatch: the 'GET /wiki/rest/api/content' doc block at 87-89 dangles directly above pageBodyText (91-94) instead of getPage (111); it claims v1 is used because v2 'for some pages' omits body.storage, but the comment at 43-45 records the opposite (verified live 2026-12-07: v1 always returns body.storage; v2 sometimes does) | low | verified | Attach the v1-GET rationale to getPage's own doc and reconcile the 'for some pages' claim with the 2026-12-07 note at 43-45
modules/atlassian/src/confluence.ts:79	dead-code candidate: updatePage (convenience GET+PUT with no confirmation seam) is exported from the single-entry barrel api.ts but is not called anywhere in src/ or tests; its own doc says 'tools use the split pair' | low | verified | Remove updatePage and its barrel export, or mark it intentionally public API
modules/atlassian/src/credentials.ts:137	inconsistent error type: clientFor throws a generic Error for 'multiple sites connected' while every other failure in the class (133, 136) throws AtlassianError, so upstream handlers matching on AtlassianError code won't catch this case | low | verified | Throw AtlassianError (e.g. 'InvalidSite' or 'NotAuthed') with the same message
modules/atlassian/src/credentials.ts:33	minor unbounded growth: the skipped Set is only cleared on connect (line 83); one entry per session-id that ever skipped atlassian_connect persists for the lifetime of the Core | low | unverified (did not observe a per-session teardown call to clear the Set from a host/session lifecycle; needs a check of how one AtlassianCredentials instance maps to sessions) | Clear on session end / project detach, or key by a bounded structure
modules/atlassian/src/client.ts:12	dead option: ClientOpts.baseUrl.confluence is accepted but never read — the client only ever uses baseUrl.jira (line 92); confluence URLs are built by string-prefixing /wiki (confluence.ts:17,23,107,123,137) | low | verified | Drop the confluence field or wire it through; the comment marks it 'Reserved for scoped tokens (D20)'
modules/atlassian/src/client.ts:188	unsafe cast: parse returns `undefined as T` for an empty 2xx body, so a consumer doing e.g. `resp.results.length` on a postJson/putJson result would throw at runtime; no consumer observed to do so yet | low | unverified (did not inspect every postJson/putJson caller for property access on possibly-undefined results; needs a scan of jira.ts/confluence.ts call sites) | Return `null as T`/document the contract, or make empty-body methods return `Promise<T | undefined>`
modules/atlassian/src/adf.ts:99	duplicated conversion concern with inconsistent shape: textToAdf (plain-text ADF, no marks) and markdownToAdf in adf-md.ts (rich ADF with marks) both convert text->ADF but produce different node shapes for the same input | low | verified | Document when each is intended, or route the plain path through the markdown subset so both produce identical ADF
modules/business-policy/src/check.ts:31	stringly-typed coupling: RuleId literals 'passwords'/'privacy' hardcoded in applyOutbound/nonPasswordViolations (lines 31, 63, 65, 66) rather than derived from the rule registry | low | verified | add capability flags to Rule (e.g. renders: 'redact-line' vs 'withhold') and select rules by capability instead of id literals, so a third rule type does not require editing check.ts
modules/business-policy/src/project.ts:47	blocked assistant tool calls are recorded with where: 'tool' (line 47), same as tool-result violations in check.ts, so the two violation sources are distinguished only by rule/hint strings | low | unverified (grep consumers of out.blocked (modules/channels) for any code relying on where='tool' meaning tool results; no test run) | introduce a distinct Where value (or sub-hint namespace) for call-level blocks vs result-level blocks, or document the contract on the Violation type
modules/business-policy/src/project.ts:67	type cast `as Msg` in projectPlain to silence the literal-object type narrowing | low | verified | branch on m.role === 'system' | 'user' (or widen Msg to a plain-text union) so the return type narrows without a cast
modules/business-policy/src/rules/privacy.ts:43	magic numbers: card digit bounds 13/19 and phone digit bounds 9/15 inline in cardOk/phoneOk without named constants | low | verified | hoist to named consts (MIN/MAX_CARD_DIGITS, MIN/MAX_PHONE_DIGITS) next to the regexes for maintainability
modules/business-policy/src/secretKeys.ts:20	NON_SECRET_PREFIX Set literal on a single line >150 chars (line 21) hurts diff review | low | verified | break the array/set into one entry per line
modules/atlassian/src/tools.ts:429	stray double blank line | low | verified | delete the empty lines
modules/atlassian/src/jira.ts:87	duplicated URL construction pattern (same at :111, :426) | low | verified | extract a siteUrl(baseUrl, path) helper
modules/atlassian/src/storage-xml.ts:33	renderFenced silently drops a fenced body whose CDATA does not match (if (!m) return ""), contradicting the file header claim 'content is never dropped' | low | verified | fall back to escaped plain text instead of empty string
modules/atlassian/src/storage.ts:16	titleOf/param regexes do not guard against nested macro markup; correctness depends on replaceMacros running first | low | verified | document the ordering dependency in a comment
modules/atlassian/src/tools.ts:195	confluencePageTool silently re-resolves the client when the URL's site differs from the requested one | low | verified | include the resolved site in the rendered output so the user can see which site was used
modules/atlassian/src/types.ts:120	atlassianErrorMessage is a thin re-export of errorMessage(e) with no observed callers | low | verified | inline at call sites or remove
modules/atlassian/src/jira.ts:200	requireJql is exported and referenced only by api.ts; jira_searchTool inlines its own empty-check instead of reusing it | low | verified | use requireJql in jira_searchTool or delete the export
modules/atlassian/src/format.ts:24	projectOutput hardcodes 'unknown' as the content type passed to ctx.projectText | low | verified | pass an actual content type from the caller
modules/atlassian/src/tools.ts:489	createIssueNow mixes createmeta resolution, assignee resolution and POST in one function with three distinct failure modes | low | verified | split into resolveCreateMeta, resolveAssignee, postCreate
modules/atlassian/src/storage.ts:20	param() constructs a RegExp per call with the name interpolated directly | low | verified | precompile a template and pass the name as an argument
modules/atlassian/vitest.config.ts:2	per-module coverage thresholds (lines:90, branches:80) may drift from the repo-wide test:coverage thresholds | low | unverified (would require reading the root coverage config and running pnpm test:coverage, both unavailable in read-only role) | share thresholds via a preset
modules/business-policy/src/api.ts:1	none — pure re-export facade with no logic | low | verified | keep as-is
modules/channels/src/claude/adapter.ts:87	Dead public surface: `loginStatus` has no production caller; only modules/channels/test/claude.test.ts and the internal `listModels` use it, yet it is exported as part of the `ClaudeCliAdapter` public API | low | verified | Make `loginStatus` private (used only by `listModels`) and remove `ClaudeLoginState` from api.ts exports if no host needs it
modules/channels/src/claude/claudeProbe.ts:30	Lexical branch count 12 on probeHelpEffort/probe (above the >10 heuristic); confirmed to be the intended 4-outcome decision table (success / known-no / spawn-error / timeout), not accidental complexity | low | verified | Optionally split spawn-error and non-zero-exit branches into one `classifyOutcome()` helper; current shape is readable as-is
modules/channels/src/claude/claudeProbe.ts:60	Swallowed-error pattern `await reading.catch(() => {})` (also at modules/channels/src/claude/adapter.ts:80) hides stdout read failures after a successful exit | low | unverified (no diagnostic of a lost stdout read after exit was observed; requires a fault-injection test on the stdout async iterator to confirm reachability) | Record the rejection via the DebugSink so a broken stdout after a clean exit is observable in diagnostics
modules/business-policy/src/secretTypes.ts:19	Dead interface field: AssignmentContext.sep is populated in assignmentSpan (modules/business-policy/src/secretScan.ts:173) and read only in freeTextSecret via the ctx.format === "unknown" branch (modules/business-policy/src/secretKeys.ts:86), but TextFormat no longer includes "unknown" (modules/business-policy/src/types.ts:24), so the read is unreachable | low | verified | Remove sep from AssignmentContext (and the m[2] capture use at modules/business-policy/src/secretScan.ts:173) and drop the unused sep parameter in freeTextSecret/secretValue, or restore the "unknown" format if it is still intended
modules/channels/src/stream.ts:139	dead doc comment: JSDoc 'POST a chat request and return the streaming body…' is orphaned above interface StreamCallCtx and belongs to postForStream (line 159), which has no doc | low | verified | move the comment to postForStream at line 159
modules/channels/src/transient.ts:18	transience detected by regex on e.message ('connection failed|fetch failed|…'); a wrapper like 'connection failed: 401 unauthorized' would be classified transient and retried; only BusinessPolicyError is pre-excluded | low | unverified (needs a behavioral test: feed isTransientError an Error('connection failed: 401 unauthorized') and trace engines/modelRetry retrying a 401; no such producer was observed in the read scope) | classify by error class/status before message matching, or extend the pre-exclusion list for auth-carrying wrappers
modules/code-health/src/metrics.ts:29	bare catch around scanBrace/scanIndent reports measured:false with no log, so a scanner crash is indistinguishable from an unknown file extension | low | unverified (no reproduction of a scan failure (e.g. malformed input to scanBrace) was observed in scope) | log or attach the thrown error to FileMetrics (e.g. a scanError field) so crashes are distinguishable from 'not measured'
modules/code-health/src/metrics.ts:8	test-skip patterns (.skip(, .only(, xit, xdescribe, @Ignore) are counted in the same suppression metric as lint/type suppressions, conflating two different concerns | low | unverified (no fixture containing a real test.skip was run through scanMetrics to confirm the conflation in rendered output) | split SUPPRESSION_RES into lint-suppression and test-skip categories and report them separately in MetricsSummary
modules/context/src/images.ts:33	maxBytes check uses Math.floor(base64.length * 0.75) on the raw string length, but sniffBase64 strips whitespace via .replace(/\s/g, "") before sniffing; if the base64 carries embedded whitespace, the byte estimate is slightly over-stated (could drop an in-limit image). | low | unverified (No test exercises a base64 payload containing embedded whitespace (e.g. line breaks); behavior on such input not directly checked. Add a unit test with wrapped base64 to confirm whether an in-limit image is incorrectly dropped.) | Compute the cleaned base64 once (const clean = base64.replace(/\s/g, "")), use clean.length for both sniffing and the byte estimate, or estimate bytes from the decoded buffer length.
modules/config/src/store.ts:19	SelfWriteGuard.hashes Map grows with one entry per written file and is only cleared by syncLayer (full replace); individual deletes are handled, but a long-running process with many distinct files accumulates entries. | low | unverified (No test exercises unbounded growth over many distinct files; memory impact not measured. Confirm via a test that writes N distinct files and checks map size, or document the expected bound.) | Bound the map (e.g. evict oldest on size threshold) or rely on syncLayer refresh; negligible while file count stays small.
modules/config/src/userDir.ts:12	STEWART_CONFIG_DIR is returned verbatim with no path.resolve/validation; a trailing-slash or relative value flows into later path.join calls. | low | unverified (No test asserts behavior for a relative or trailing-slash STEWART_CONFIG_DIR; downstream consumers not traced for handling of such input.) | Return path.resolve(env.STEWART_CONFIG_DIR) to normalize relative paths and trailing separators.
modules/code-health/src/scan.ts:49	maskBrace block-comment search uses raw `src` (src.indexOf("*/")) while the main mask loop iterates the masked array `a`; a literal masked earlier in the scan contains spaces in `a` but still its original characters in `src`, so the comment-end search operates on inconsistent state | low | unverified (Direct behavioral check via node/tsx execution was denied to the read-only role; only the checked-in coverage report (modules/code-health/coverage/coverage-final.json) confirms the function is exercised, not its output on this input shape) | Run the block-comment search over the same array the loop walks (or re-derive `src` per step), and add a regression test with a string literal preceding a block comment
modules/code-health/src/scan.ts:83	maskIndent triple-quote scan uses src.indexOf(q, i+3) on raw src, so a string literal that itself contains the triple-quote sequence is not masked correctly (single-line masking of that literal is also skipped because the `"`/`'` branch is only reached via else-if) | low | unverified (No runtime execution allowed for this role; claim is from reading the else-if chain at modules/code-health/src/scan.ts:80-90, not observed behavior) | Mask the inner literal first (or document the known limitation) and cover it with a test case
modules/code-health/src/types.ts:111	misnamed module: types.ts holds 15 functions of report merge/aggregate/render/batching/request-detection logic (~150 code lines) beyond the type declarations | low | verified | split into types.ts (declarations only) and report.ts (proposed: modules/code-health/src/report.ts) for bandFor/batchInventory/mergeReports/aggregate/renderReport/isHealthCheckRequest/isSourceFile
modules/config/src/loader.ts:43	misleading name/docs: migrate() is documented as 'per-version migrations... older docs get upgraded key-by-key' but only injects a default version key; no key upgrades exist | low | verified | rename to addDefaultVersion or fold into the schema preprocess so the migration story is honest
modules/engines/src/modelRetry.ts:9	untested branch: early-resolve on abort in sleep() never covered (coverage shows 0/4 hits); aborting a request mid-backoff falls to an unverified path | low | verified | add a unit test that aborts the signal while sleep is pending and asserts it resolves promptly
modules/engines/src/nativeLoop.ts:82	coupling to module-level mutable state: readGuards WeakMap is only set in nativeLoop.run(); calling executeCall/executeBatch outside run() silently disables the read-dup guard | low | verified | pass the ReadGuard (or Guards) explicitly through executeBatch/executeCall instead of the shared WeakMap
modules/engines/src/claudePolicy.ts:74	duplicated predicate: policyOn(turn) and passwordsOn(turn) (line 45) are byte-identical | low | verified | delete passwordsOn and use policyOn everywhere (or vice versa)
modules/engines/src/exploreGuard.ts:74	possible intent drift: scratch-script nudge (SCRATCH_SCRIPT regex, line 10) is only triggered on WriteFile (line 57) but targets script files (Python, shell, etc.) written under a temp path or a project-root hidden path; project-root files are never hidden so the hidden-path alternative of the regex can only match temp paths | low | unverified (missing check: no test run (run pnpm -r test in modules/engines) and no consumer audit of scratch-script behavior; regex-to-call-surface mismatch read from source only) | confirm intended trigger surface; if EditFile-written scratch scripts should also be nudged, extend the record() dispatch, else drop the hidden-path alternative from the regex
modules/engines/src/claudeComplete.ts:45	drain() silently keeps only the last stdout line; a trailing non-JSON line from the CLI (e.g. a warning) would be parsed and reported as the opaque 'no result from Claude CLI' error, discarding the real payload | low | unverified (requires running the Claude CLI with --output-format json under a noisy environment (node execution and the vitest run were both denied to the auditor role)) | keep all lines, take the last one that parses as a JSON object, and surface the raw tail in the error message when none does
modules/diagnostics/src/debug.ts:40	standalone-Bearer regex char class [A-Za-z0-9._~+/=-] excludes quotes, so a quoted form like Bearer "secret" is not redacted unless the exact token is also in the secrets list | low | unverified (node -e probe of the regex was denied (read-only auditor); tests in modules/diagnostics/test/debug.test.ts pin only unquoted and header forms, not the quoted case) | add an optional surrounding-quote capture to the second replace, or document the exact-secrets-list requirement next to redact()
modules/engines/src/claudeCode.ts:190	the 3 s SIGTERM fallback timer in cancelWatch is never cleared, so after a normal, quick turn it can fire and call kill() on an already-exited proc | low | unverified (would need a live spawn/abort timing run (test runners and node execution denied to the auditor role); impact is limited to killing a dead process) | clear the timeout from the detach function returned by cancelWatch (it is called in runAttempt's finally)
modules/kernel/src/events.ts:63	pending key is serialized with ':' separators and split back on flush; a taskId containing ':' would misparse and corrupt the flushed delta's taskId/kind | low | unverified (needs a unit test emitting a text_delta with a taskId containing ':' and asserting the flushed event's fields) | store {runId, taskId, kind} in the pending map value instead of the key, or use a non-colliding separator
modules/kernel/src/procStart.ts:54	spawn() uses 'handle: undefined as unknown as ProcessHandle' to satisfy the interface, a type-assertion code smell (behaviorally safe: handle is assigned before the returned object is observed) | low | unverified (confirmed by reading the assignment order in spawn(); no runtime check needed, impact is stylistic) | declare handle in a two-step local: run() first, then build Attempt, or make Attempt.handle definite via a constructor
modules/engines/src/readGuard.ts:51	SHA-1 (node:crypto) used as a non-security content fingerprint; heavier than needed | low | verified | use a cheap non-cryptographic hash (e.g. FNV-1a/djb2) or a length+sample fingerprint; collision risk is irrelevant for the repeat-read guard
modules/interaction/src/interaction.ts:72	`resolve: undefined as never` cast to satisfy the Entry interface; field is actually assigned inside the Promise constructor at line 74 | low | verified | split Entry into an internal pending shape without resolve, or assign resolve before constructing the entry to drop the cast
modules/engines/vitest.config.ts:1	coverage include is src/** only; vitest.config.ts and api.ts-style re-export shims outside src are excluded | low | unverified (coverage run not executed (test runner not permitted in read-only role); only the include pattern was inspected) | acceptable as-is; if the 90% line threshold is meant to cover the public surface, note the config file is intentionally out of scope
modules/kernel/src/shellEnv.ts:34	ProcessHandle local `handle` (definite-assignment without initializer) used inside the setTimeout callback at line 41 before the compiler-proven assignment; the type checker passes (verified via IDE diagnostics), but the pattern is fragile and reads as a possibly-uninitialized reference. | low | verified | Restructure to declare `let handle: ProcessHandle | undefined` (or assign inside the try and only register the timer after a successful run) so the callback's use of the local is type- and flow-obvious.
modules/kernel/src/shellEnv.ts:74	In `withShellEnv`, the pre-start `cancelled` path (cancel/killTree called before `resolveShellEnv` settles) is only honored on the env-lookup promise; the awaited `resolveShellEnv` promise itself cannot be aborted, so a hung env resolution defers cancellation until it settles (bounded by the 5000ms default timeout). | low | unverified (Behavior not exercised at runtime; typecheck was not run (RunTerminal denied). The bound is the code-read inference that `resolveShellEnv` rejects/settles within `timeoutMs`; confirm by a test that calls `cancel()` before env resolution and asserts prompt settlement.) | Track an AbortController passed to `resolveShellEnv` (or document the bound) so cancel during env resolution is immediate.
modules/ledger/src/ledger.ts:43	`load()` silently discards any JSON.parse failure as 'torn tail' — a corrupted mid-file line is also skipped without log or counter, so silent ledger data loss is indistinguishable from the intended torn-tail case. | low | unverified (No test was run (RunTerminal denied for this read-only role); the claim is from code reading only — verify by a unit test feeding a corrupted middle line and asserting it is skipped without signal.) | Count or log skipped lines (e.g. via `host.log`) so corruption is observable; torn-tail skip is correct only for the last line.
modules/permissions/src/preview.ts:10	dead / duplicated public surface: isExternalPreview is exported (modules/permissions/src/api.ts:2) but unreferenced in src; the same 'external' predicate is re-implemented inline as groupOf (modules/permissions/src/permissions.ts:29) and safeGroup (line 34) | low | verified | Either implement Permissions.decide via isExternalPreview (delete groupOf/safeGroup) or drop isExternalPreview from the public API if no external consumer uses the @stewart/permissions entry point
modules/models/src/caps.ts:66	Repeated `(out as Record<string, unknown>)` / `(next as Record<string, unknown>)` casts in capsFor and mergeCapsRecord paper over Partial<ModelCaps> being unassignable by dynamic key; a future non-string or missing-key ModelCaps field would be silently accepted | low | verified | Use a helper like `type CapsField = keyof ModelCaps` and a checked setter that validates the key against `Object.keys(ModelCaps-like)`, or type the record as `Record<CapsField, unknown>` once at the modelCaps type site
modules/permissions/src/grants.ts:71	revoke() clears chatCats/chatProgs/alwaysCats/alwaysProgs but never alwaysGroups, so a D21 group grant (e.g. "ATLASSIAN") recorded via record("always", ...) can only be cleared by dropping the whole Grants instance | low | verified | Add an optional `group` parameter (or a dedicated revokeGroup) that removes from alwaysGroups, mirroring the per-category revoke path
modules/models/src/caps.ts:30	qualPassed body (lines 31-32) shows 0 executions in the checked-in coverage-final.json, and isCosting (lines 71-73) likewise shows 0 in-module executions; the functions are exported publicly so they may be exercised from other packages whose coverage is not captured here | low | unverified (Ran `pnpm -r test:coverage` (or the equivalent vitest --coverage for modules/models) and re-read coverage-final.json to confirm qualPassed f>0) | Add in-module unit tests in modules/models/test covering qualPassed (passed/stale/undefined) and isCosting (reported/priced/undefined/other) so the 90%/80% thresholds in vitest.config.ts do not rely on out-of-module callers
modules/roles-skills/src/roles.ts:28	Doc contract not met: `validateRoles` claims a bound agent must 'exist and serve the role's capability', but roleAgentErrors only checks existence (byId.get); no capability check remains in the file | low | verified | Either restore the capability validation or soften the doc comment to state existence-only is checked
modules/roles-skills/src/defaults/pipelineSkills.ts:72	CodeMetrics flags a 'suppression' but it is the literal text `@ts-ignore / eslint-disable` inside a skill body string — not an actual suppression | low | verified | None (informational); no action needed
modules/session/src/child.ts:199	redundant nested admission: childTurn wraps runChild in this.admitted(req.chosen, ...) while its caller delegate() (child.ts:150, via limits.asReader/asWriter) already holds an admitted() slot on the same channel for the whole task; the inner admission is a no-op when the chosen agent matches and otherwise acquires/releases a second concurrent slot on a different channel | low | verified | drop the inner this.admitted() in childTurn and call this.runChild(...) directly, keeping the single admission in delegate(); if the inner one exists to cover a future direct caller, document that invariant in a comment
modules/session/src/child.ts:183	silently swallowed error: admitChannel's catch returns a no-op release with no log when channelFor() rejects, so a misconfigured channel name silently disables the per-channel parallelism cap | low | unverified (code shape read directly, but the reachable impact (channelFor rejecting for a configured channel) was not traced; the missing check is a read of the ChannelFactory/channelFor implementation and its failure conditions in @stewart/channels) | add this.d.host.log(`admission skipped for unknown channel '${agent.channel}'`) in the catch, or throw since a valid config should always resolve the channel
modules/session/src/sessionTools.ts:81	preview/execute contract mismatch: spec declares 'command' required, execute (line 86) throws when command is missing/empty, but preview (line 81) maps a missing command to an empty argv and shows an empty command instead of surfacing the error | low | verified | Have preview throw (or return an error notice) when command is missing/empty, mirroring execute's validation, so the approval card cannot show a blank command
modules/session/src/sessionTurn.ts:86	dense assembly function: task() is 38 lines with an 8-entry inline ToolRegistry array literal mixing 5 different tool sources; hard to scan and extend | low | verified | Extract a buildHostTools(env, w, children, o) helper returning the ToolRegistry, keeping task() as the orchestration skeleton
modules/session/src/session.ts:131	fire-and-forget 'void this.send(...)' inside requeueSteers, called from runTurn/resumeRun catch/finally paths: a synchronous throw from send would mask the finally bookkeeping (active.delete) and the failed-run event already emitted | low | unverified (send() (modules/session/src/session.ts lines 28-35) contains no obvious throwing path beyond ids.next(); the masking risk is hypothetical until a throwing IdGen/enqueue is exercised in a test) | Wrap each requeued send in try/catch and log, or move requeueSteers before the finally-sensitive emission so a send failure cannot disturb run-state cleanup
modules/session/src/stepSave.ts:18	swallowed error: save().catch(() => {}) silently drops mid-turn persist failures; the coalescing loop still retries, but if persist keeps failing the last state is lost with no log | low | verified | Pass an on-error callback into stepSaver and log (at warn level) persist failures, keeping the coalesce-retry behavior
modules/session/src/policyGate.ts:12	unbounded module-level 'continued' Set: one entry per session|channel for the process lifetime, never evicted on session drop (only reset via resetPolicyAnswers, which tests call) | low | verified | Store the continued-set entries on the per-session state (e.g. keyed by sessionId in SessionService, dropped in dropSession) or add a size cap
modules/session/src/usage.ts:18	duplication: recordUsage (lines 18-27) reimplements the ledger-record + cost-cap + abort block of onUsage in taskEvents.ts (lines 31-41); drift risk in cost accounting | low | verified | extract a shared accumulateCost(run, cost, agent, ledger) helper used by both the engine 'usage' event path and the function-agent path
modules/session/src/taskRun.ts:88	non-null assertion c.st.prev!.id in escalate() (also line 90) relies on runChain always setting st.prev before the first escalation | low | unverified (no unit test observed that asserts escalation on a first-attempt failure; runChain line 209 sets st.prev after tryAgent returns, so the invariant is structural but not test-pinned) | take prev: AgentDef as a parameter of escalate() so the caller (tryAgent line 178) supplies the invariant
modules/session/src/taskRun.ts:129	ts.reason = "" as FinishReason cast (repeated at lines 155 and 179) hides state-reset intent and could mask a missed reset | low | verified | introduce a resetTaskState(ts) helper (or a sentinel FinishReason) instead of casting the empty string
modules/session/src/turnState.ts:87	abortRace adds an 'abort' listener (once) that is never removed when p settles first; listener lingers until signal fires or GC of the run | low | unverified (behavioral leak not measured; the listener is { once: true } and the signal/controller are per-run (newRunState) so impact is bounded to run lifetime — confirm with a test that asserts no listener remains after normal settle) | use AbortSignal.prototype.throwIfAborted with a Promise wrapper, or removeEventListener in a finally after Promise.race settles
modules/session/src/taskVerify.ts:22	externalCite closure memoizes the gate decision in ts.externalCites but not the resolved absolute path, so each token resolution re-runs deps.paths.resolveExternalCitation | low | verified | add a local Map<string, string> (token -> abs) alongside the decision memo to skip re-resolution within one verify
modules/session/src/history.ts:240	dead code: re-export imgBytesToB64 (bytesToB64) has no consumers outside its own export chain (api.ts re-export, dist build artifacts) and no test usage | low | verified | remove the re-export and the bytesToB64 helper unless a consumer is added
modules/session/src/plan.ts:150	markDone/markFailed dereference this.st! with a non-null assertion; callers in drivePlan guarantee prior load, but any new caller path that skips load() (e.g. direct API use, tests) would throw TypeError instead of a clear error | low | unverified (typecheck/test pass confirming no call site invokes markDone/markFailed before state()/load() is populated) | replace the assertion with `const st = await this.load(); if (!st) throw new Error('plan not loaded')` in markDone and markFailed
modules/session/src/persist.ts:42	list() of the session dir is assumed to return bare names: the handler joins `${name}` directly, while every other listing site in this module (history.ts:125,214,195) first does name.split('/').pop() — inconsistent handling suggests list() semantics may differ between host ports | low | unverified (check HostPort.files.list contract in @stewart/kernel (VS Code + JetBrains implementations) for whether entries are relative or absolute paths) | align with the sibling code: `const base = name.split('/').pop() ?? name` before deleting
modules/session/src/planDrive.ts:61	unguarded non-null assertion `(await w.plan.state())!`; if the plan state was lost (e.g. plan file deleted between approval and drive), currentMilestone(st.plan) throws TypeError instead of surfacing a 'plan missing' failure | low | unverified (trace all drivePlan callers to confirm the plan file cannot be absent at entry (e.g. dropSessionArtifacts running concurrently)) | `const st = await w.plan.state(); if (!st) return { status: 'failed', ... }` with a plan.missing reason
modules/session/src/history.ts:209	delete() performs file removals and onDelete hooks without any try/catch; a partially deleted session (file gone, image dir or tracker state left behind) is left silently, and prune() would surface it as an unhandled rejection | low | unverified (check callers of ChatHistoryStore.delete (prune, explicit delete UI paths) for outer error handling) | log-and-continue per delete like persist.dropSessionArtifacts does, or rethrow with context
modules/setup/src/probe.ts:169	swallowed errors / unhandled rejection: opts.rest's promise is consumed only inside this race; if the caller cancels or the run is superseded before the rest branch runs, the rejected ranking promise is never observed | low | unverified (runtime trace of start/cancel/supersede interleavings plus a vitest case passing a rejected rest promise; not run (test gate denied to read-only auditor)) | attach a persistent .catch noop to opts.rest in start() before storing (this.rest = opts.rest.catch(e => { /* logged */ return []; })) so rejection is always handled exactly once
modules/setup/src/probe.ts:179	modifies this.order/enqueuedAt while iterating the appended tail and emits per item, mixing state mutation with the probe loop | low | verified | append the whole validated tail (with dedup) in one pass, emit once, then probe each; keeps snapshots consistent between emissions
modules/setup/src/probe.ts:44	cohesion/length: SetupProbeRunner (~250 lines, 13 methods) owns queue, lifecycle, retries, drain and events; only the most complex unit in the set | low | verified | extract lifecycle (start/retry/cancel/finish) or the drain/wedge policy into a small collaborator if it grows further; acceptable today
modules/setup/src/draftChannels.ts:116	swallowed errors: rollbackDraftChannels .catch(() => {}) on restore and delete, so a failed rollback is silent and cancel reports success | low | verified | log or return the failure reason from the rollback path instead of silently continuing (or rethrow as a logged, non-fatal warning surfaced to the session)
modules/setup/src/recommend.ts:112	swallowed errors: researcherReply's catch returns undefined, so a mid-stream failure and a genuinely empty reply both surface as the uninformative 'researcher failed' | low | verified | capture the error message and pass it through RecommendResult.error (e.g. 'researcher failed: <message>') for diagnosability
modules/setup/src/recommend.ts:108	magic number: hardcoded AbortSignal.timeout(60_000) unlike the named SMOKE/RANK_TIMEOUT_MS constants used by the probe path | low | verified | hoist to a named constant (e.g. RESEARCH_TIMEOUT_MS) in recommend.ts or probeTypes.ts
modules/setup/src/recommend.ts:197	non-null assertion first! on channels.find(...) is only safe via the caller's empty-check in recommendAssignments; the guard is implicit in call order | low | verified | make pickResearcher defensive (return optional / fall back to the first non-empty channel with an explicit check) so the invariant is local to the function
modules/setup/src/probeDrain.ts:72	inconsistent timeoutMs: custom smoke path receives deps.timeoutMs ?? SMOKE_TIMEOUT_MS (line 70) but the built-in smokeModel path receives raw deps.timeoutMs (line 72), so an unset timeoutMs falls back differently between the two paths (harmless if smokeModel applies its own default, a silent inconsistency otherwise) | low | unverified (read smoke.ts's own default-timeout handling in smokeModel to confirm whether the raw-undefined pass is benign; not performed) | compute const timeoutMs = this.deps.timeoutMs ?? SMOKE_TIMEOUT_MS once and pass it to both smoke?.() and smokeModel()
modules/setup/src/bench.ts:78	swallowed error: measureSpeed/measureTools/measureEdit/measureJson each catch everything and return {} (or jsonOk:false) with no log, so a channel failure during bench is indistinguishable from a genuinely empty result | low | verified | best-effort is deliberate (documented in the benchModel comment), but capture the error (e.g. a `benchErrors` field on ModelPerf or a debug log) so a total bench failure is diagnosable
modules/setup/src/bench.ts:95	measureTools throws on the first failed probe (line 95), so a partial reliability is never recorded: 2-of-3 trials succeeded but the third threw -> {} instead of toolReliability: 0.67 | low | verified | count probe-call failures as non-ok trials (ok++ / total++) instead of aborting, or keep the throw but note the asymmetry in the comment
modules/setup/src/cascade.ts:86	comma-expression mutation `(next.agent = r.to), (hit = true);` (also line 87) is non-idiomatic; most formatters and strict ESLint configs reject it, and it obscures intent | low | verified | split into two statements: `next.agent = r.to; hit = true;`
modules/setup/src/assignScore.ts:48	model-name regex heuristic (/coder|code|devstral|codestral|deepseek|qwen.*instruct/i) scores 'coding model' from the string, which both under- and over-matches (e.g. any model with 'code' in the name; qwen-instruct non-coding variants) | low | unverified (no repo-wide check that ModelCaps carries a structured coding flag to substitute for the regex; behavior of specific model names not executed (test runner denied)) | prefer an explicit capability flag (caps.coding or a catalog marker) when available and fall back to the regex; or document the heuristic as a soft preference only
modules/setup/src/session.ts:138	Inconsistent dead-phase guard: back() explicitly rejects 'saved'/'cancelled' while advance() relies only on the undefined-gateError fallback for those phases | low | unverified (no test exercised back() or advance() from 'saved'/'cancelled'; grep of modules/setup/test found no such case) | Use the same explicit phase guard in advance() (or a shared canAdvance/done helper) instead of relying on gateError's 'session is finished' fallback
modules/setup/src/smoke.ts:118	Settle tracking can never resolve when the probe times out: ret = it.return?.() may reject forever if the adapter ignores abort, so the onSettle promise never settles | low | unverified (real channel-adapter behavior on abort (whether it.return rejects forever) not tested; documented contract in modules/setup/src/probeTypes.ts says onSettle 'may never resolve') | Cap it.return() (or the allSettled await) with its own deadline so the settled promise always resolves; queue drain currently falls back to drainMs
modules/setup/src/session.ts:243	Backup dir name parsed with p.split('/').slice(-2)[0] in undo() | low | unverified (assumes files.list returns '/'-separated absolute paths; the list() contract in @stewart/kernel was not read) | Derive the dir name from the HostPort files.list contract (or list with a separator-aware API) instead of string slicing
modules/setup/src/settingsEscalation.ts:23	Dense multi-clause no-op condition mixing three independent emptiness checks | low | unverified (readability judgment only; no behavior defect observed and no runtime check needed) | Extract isNoOpEscalation(escalation, saved) to make the early-return intent explicit
modules/setup/src/setupContext.ts:83	countFileLoc awaits file reads serially across up to 20,000 files; the 2s wall deadline may truncate the LOC tally on large workspaces | low | unverified (performance hypothesis; no measurement of tallyFiles duration on a large workspace was performed) | Read files concurrently in bounded batches (or skip reads past the deadline earlier) so sizeClass is less deadline-sensitive
modules/setup/src/session.ts:179	recordCandidate silently drops results once done >= total (guard at line 176), so a caller double-recording a candidate loses data without any signal | low | unverified (the drop is intentional per comment and test modules/setup/test/session.test.ts:103, but operational impact of a real double-record was not observed) | Keep the drop (documented contract) but count/log dropped records for observability
modules/slash/src/commands/init.ts:85	fire-and-forget promise: void ctx.interaction.ask(...).then(...) has no .catch, so a rejection from the ask itself (not the inner send) would be swallowed as an unhandled rejection | low | unverified (checked whether the questionPrompt/interaction.ask contract can reject (e.g. read modules/interaction source and SlashContext type in modules/slash/src/types.ts) or ran an integration test rejecting the ask) | append .catch((e) => ctx.say(`Init: ${e instanceof Error ? e.message : String(e)}`)) to the promise chain
modules/tasks/src/changes.ts:38	dead code: helper lines() is never called (nulLines is the in-use counterpart) | low | verified | delete the unused lines() helper (lines 38-43); nulLines already covers the NUL-separated git listings
modules/toolcall-format/src/api.ts:2	API-surface gap: buildToolsBlock and ToolCallStreamFilter are imported from @stewart/toolcall-format in packages/core/dist/tools/toolLoop.js:2 but are not re-exported by api.ts (and absent from modules/toolcall-format/dist/api.d.ts), so any live consumer of that import fails at load; if the import is only in stale build output the finding does not apply | low | verified | verify whether packages/core is a live consumer; if so add buildToolsBlock and ToolCallStreamFilter to the api.ts re-exports, otherwise regenerate/remove the stale packages/core dist import
modules/tasks/src/citeChecks.ts:5	stateful global regex CITATION (same pattern in JSON_BLOCK at modules/tasks/src/healthContract.ts:3): current call sites use matchAll which ignores/resets lastIndex, but a future .test()/.exec() call would silently shift matches | low | unverified (no runtime defect observed; missing check is a test executing .test()/.exec() on the shared regex, which was not run (test runner denied to this role)) | construct the RegExp per call (drop the g flag at use sites) or add a comment pinning the matchAll-only invariant
modules/tools/src/media.ts:22	unreachable size guard: maxReadBytes (50 MB) >= maxBytes (5 MB) so the first check always throws first | low | verified | delete the second check or use a single limit with one error message
modules/tools/src/fsRead.ts:16	hand-rolled glob atoms globClass/globBrace (and '[' escaping in globLiteral) have no test coverage; ? and ** are covered | low | unverified (ran Search over modules/tools/test: only 'src/**', '*.md', '[', '**/*.ts' glob cases found (builtins.test.ts:79-100); no class/brace coverage; regex output of those atoms not executed) | add unit tests for '[a-z]', '{ts,js}' and a literal '[' in a glob
modules/tools/src/fsWrite.ts:122	addPatchLine fallback pushes lines with no +/-/ space tag raw into both oldLines and newLines, so malformed patches can apply wrong content; @@ hunk line counts are never validated | low | unverified (code + edgeCases.test.ts:207-214 read; no test exercises a malformed hunk with untagged lines) | validate hunk line counts against the @@ header and reject untagged lines
modules/tools/src/healthBatches.ts:24	HealthBatches.execute has no test coverage anywhere in modules/tools/test | low | unverified (Search for 'HealthBatches|health_batches' in modules/tools/test returned no matches; paging math (slice(from-1, from-1+PAGE)) only read, not executed) | add a test asserting batch pagination via 'from' and the [next: ...] footer
modules/tools/src/policy.ts:10	Security-critical read-only allowlist relies on brittle per-program regex heuristics (WRITE_FLAGS, GIT_BRANCH_READONLY, SED_PRINT); new read-only programs or a flag variant are silently either denied or could miss an escape | low | verified | Consolidate the program/flag tables with per-program allow-rule functions and add a negative-case test table so a missed rule fails CI
modules/tools/src/policy.ts:93	Allowlist decision for a read-only role is made by string inspection before exec; any parser bypass (quoting, subshells beyond the tested forms) would be a policy bypass | low | unverified (No adversarial fuzz/negative test run in this audit; only code was read. The `/[><]/` check on line 93 and segment splitting at line 98 look deny-by-default, but bypass was not demonstrated) | Label as unverified: run a dedicated adversarial test suite (quotes, backticks, $(...), newlines, IFS tricks) against checkReadOnlyCommand to prove deny-by-default
modules/toolcall-format/src/shimParser.ts:164	tagBounds() hard-codes the closer string for the function= tag family while the three other families resolve closers through the CLOSERS table | low | verified | add the function= -> </function> pair to the CLOSERS table or a prefixToCloser helper so all four tag families resolve closers uniformly
modules/toolcall-format/src/callAttr.ts:59	destructuring assignment ({ name, args } = applyCallAttr({ name, args }, { key, raw, kind })) silently drops previously-read name/arguments if a later attribute key is unrecognized | low | unverified (no test case was run for a call tag with an unknown middle attribute key; needs a vitest case exercising an unknown key between name and arguments) | replace with explicit assignment: const next = applyCallAttr({ name, args }, { key, raw, kind }); name = next.name; args = next.args;
modules/toolcall-format/src/callAttr.ts:64	docstring says -1 when incomplete or malformed but the indexOf fallback on line 70 only runs for malformed tags; an incomplete tag resolves to its next > instead of -1 | low | unverified (behavior for a truncated call tag without a closing > was reasoned from the code but not executed; needs a unit test of callAttrTagEnd on truncated input) | either return -1 when scan is non-null and !scan.complete, or correct the docstring to state the fallback behavior
packages/core/src/handlers/chat.ts:42	inconsistent mention handling: handleChatSend runs slashPlainText before expandMentions (line 31) but handleChatSteer expands mentions on raw text (line 42) | low | unverified (did not inspect slash.runSlash/slashPlainText in @stewart/slash or session.steer to confirm whether the text passes another normalization downstream; the asymmetry is read directly from chat.ts but its behavioral impact is unproven) | apply slashPlainText(p.text) in handleChatSteer too, or document that steering intentionally keeps the raw text
packages/core/src/handlers/integrations.ts:129	dead expression: `core.ctx(p.projectId);` — result unused, no side effect (core.ts:246 already rejects unknown methods) | low | verified | delete line 129; same pattern at integrations.ts:150 in handleAtlassianReadEnv where it is also dead since line 152 calls core.ctx again
packages/core/src/handlers/config.ts:119	unvalidated YAML shape cast: `parseYaml(...) as { items?: { id?: string }[] }` — malformed user roles.yaml (e.g. items: 5, non-object rows) is tolerated by the `.filter` but row fields are accessed untyped | low | verified | reuse the roles schema for validation, or add a typed helper for reading roles items (same cast at config.ts:131, config.ts:154, config.ts:183)
packages/core/src/handlers/modelsReprobe.ts:34	silent `.catch(() => undefined)` swallows reprobeWindow errors — no log; a consistently failing channel is indistinguishable from 'no larger window' | low | verified | log the error via ctx.host.log before returning undefined (consistent with the file's deliberate never-fail design)
packages/core/src/handlers/channelProbe.ts:49	nested await inside function-call argument: `withLiveWindow(core, ch, p.model, await ch.probeCaps(p.model))` hurts readability | low | verified | hoist to `const caps = await ch.probeCaps(p.model); const mergedCaps = await withLiveWindow(core, ch, p.model, caps);`
packages/core/src/handlers/models.ts:95	empty catch with only a comment in the requalify loop — suite failures are invisible to the user (only the aggregate answer is shown) | low | verified | log the per-agent suite error (deliberate 'one failing suite must not abort the rest' design)
packages/core/src/handlers/modelsCaps.ts:37	silent `.catch` on probeCaps in refreshOne — per-model failures are skipped without any log | low | verified | log the per-model probe failure before returning false (deliberate skip-and-continue design)
packages/core/src/handlers/config.ts:157	duplicated parse-YAML + filter roles-reader pattern in three places in this file | low | verified | extract a `readUserRolesItems(ctx): Record<string, unknown>[]` helper shared by handleRolesReset, handleRolesAddDefaults and handleRolesAssignAgent
packages/core/src/handlers/setup.ts:13	redundant one-line alias function duplicating core.ctx call sites elsewhere in the same file | low | verified | delete ctxFor and call core.ctx(projectId) at its single use site (handleSetupApprove)
packages/core/src/index.ts:1	14 star-exports create a wide, unguarded public surface; a future colliding export name between re-exported modules would surface only as a TS2308 at build | low | unverified (cross-module duplicate-export scan not run (terminal unavailable in this role); IDE diagnostics report no problems for packages/core/src/index.ts, which covers the currently-built state) | none required now; consider a boundary test asserting the re-exported identifier set has no collisions if the module list grows
packages/core/src/handlers/util.ts:103	primePriceCache checks priceCache.has then awaits priceList before set; two concurrent calls could both fetch (benign duplicate request, last write wins) | low | unverified (no concurrency test exercised; the only observed caller is Core.primeWindows fire-and-forget (packages/core/src/core.ts:151-154) which does not guard against overlapping runs) | store the in-flight promise in the map instead of the resolved value, or document the single-caller contract
packages/core/src/handlers/qualify.ts:107	untyped dispatch params cast (params as { projectId; channel; model }) — wrong keys produce undefined channel/model and a misleading downstream error instead of a validation error | low | unverified (no malformed-params test checked; cast shape inferred from read of qualify.ts:106-111 and dispatch in packages/core/src/core.ts:244-248 (dispatch passes params unvalidated)) | parse with a zod schema (as handleHello does) or add a runtime key check before dereferencing
packages/evals/src/kit.ts:147	fragile shell glob: `ls .stewart/plans/*.md | head -1` output piped unquoted into c.read; works only for single-segment session ids and relies on readFile rejecting non-relative paths | low | verified | use `c.sh("ls -1 .stewart/plans/*.md 2>/dev/null | head -1")` with explicit basename validation, or walk the directory via c.read on a known filename
packages/evals/src/runner.ts:65	EventLog.wait replaces a live waiter for the same runId without clearing the previous timer, leaving a dangling setTimeout (fires once, resolves nothing, then releases the timer) | low | verified | clear the existing timer before registering a new waiter (store the timer alongside the callback)
packages/evals/src/nodeHost.ts:105	abs() passes absolute paths through, so HostPort file access is unbounded to o.root (process.cwd() relative or absolute paths escape the sandbox) | low | verified | resolve against o.root and reject paths outside it, or document the trust boundary in the NodeHostOpts docstring
packages/evals/src/qualify.ts:44	direct read of `modelCaps` may collide with the project's `forbidden` pattern rule in pnpm check:boundaries (raw modelCaps reads listed as an example) | low | unverified (run `pnpm check:boundaries` and inspect the forbidden-pattern output for packages/evals/src/qualify.ts) | confirm via `pnpm check:boundaries`; if flagged, route the strip through a small accessor helper or add an exemption comment
packages/evals/fixture/base/src/cart.js:3	applyDiscount applies the discount twice ((1-rate) squared), so cartTotal(10, 0.1) yields 8.1 instead of 9 | low | verified | If intentional eval fault: no change. If not: return total * (1 - rate) once in applyDiscount and add a cart test pinning the single-discount behavior
packages/evals/fixture/base/src/cart.js:1	No consumer of cart.js exists in packages/evals/src (repo-wide search found no applyDiscount/cartTotal references), so intent (deliberate fault vs dead code) is unproven | low | unverified (No way to query the eval-task definitions (they may live outside this repo); a terminal execution to run the fixture test suite was also unavailable in this read-only role) | Confirm fixture intent with the eval suite owner; if it is a deliberate fault, document it in packages/evals/fixture/base/README.md
packages/evals/fixture/base/src/range.js:3	Loop bound 'i < end - 1' looks like an off-by-one bug, but the fixture test (test/range.test.js) asserts this exact behavior, so it is a deliberate quirk | low | verified | None for the fixture; add a comment if the quirk is meant to trap readers auditing it as production code
packages/evals/fixture/base/src/config.js:3	loadConfig has no test in the fixture (tests cover only strings, range, duration) | low | verified | Optional: add a node:test case reading packages/evals/fixture/base/config.json if fixture coverage parity matters
packages/evals/src/swebench/main.ts:40	worker loop in pool() has no per-task catch: a run() rejection becomes an unhandled promise rejection, the other workers keep mutating the shared `next`/`out` array, and Promise.all rejects before the remaining tasks finish | low | unverified (not executed — behavior was read only; confirm by letting one task reject in a test of pool() with parallel > 1 and observing the unhandled rejection and un-finished out[] slots) | wrap `out[i] = await run(instances[i])` in try/catch and record the failure (or collect rejections and rethrow once the loop drains) so one failing instance cannot strand the pool
packages/evals/src/swebench/run.ts:96	cleanup ordering: if writeEvalDir fails (bad eval_script content), the temp dir created at line 94 is removed in finally but the Docker image pulled in attempt() is left behind unless --rmi was given | low | unverified (not executed — no docker available here; verify by making writeEvalDir throw and inspecting `docker image ls` afterwards) | remove the pulled image (or pull lazily right before runEval) when score() throws, so failed runs do not accumulate images
packages/evals/src/swebench/logParsers.ts:130	failure-header regex `(_*) (.*)\.py:(.*) (_*)` is greedy and requires a trailing space: a header like `sympy/.../x.py:123 AssertionError` (no trailing space) or a multi-line traceback would not match, leaving the id unmapped (the line-suffix pass at lines 131-137 still catches the test name, so grading impact is limited) | low | unverified (regex not executed (node unavailable to the read-only auditor); verified only that the test fixture sympy-13757-nopatch.txt covers the plain `file.py:line` form — a trailing-text variant is not covered by any fixture) | anchor the pattern per line, e.g. /^(_*) (.+?)\.py:(\d+)(?:\s|$)/m, or drop the trailing-space requirement to make the match robust to trailing text
packages/sidecar/src/host.ts:58	unremoved listener: link.onNotification handler registered per spawned process (remoteProcess) and never deregistered; grows for sidecar lifetime | low | verified | return a disposer from RpcLink.onNotification and call it on proc.exit / killTree
packages/sidecar/src/rpc.ts:87	leak: close()/fail() rejects pending requests but never clears notificationHandlers, so handlers keep strong refs to per-process closures after link shutdown | low | verified | this.notificationHandlers.length = 0 in close()
packages/sidecar/src/rpc.ts:18	misleading type assertion: isResponse casts to RpcRequest when checking method===undefined on the message under test; runtime behavior is correct but the cast obscures intent and invites a future typo | low | verified | cast to unknown (or a local {id?: unknown; method?: unknown}) for the guard
packages/sidecar/src/server.ts:30	unbounded growth: attached Set of projectIds is only ever added to; no detach/release path exists in scope | low | verified | add a project.release (or rely on process lifetime) that removes the id and any per-project state in Core
packages/sidecar/src/debugSink.ts:74	unremoved listener: process.on('exit') registered in constructor with no corresponding off; only one sink is created per sidecar process (verified: sole construction at packages/sidecar/src/main.ts:16) so impact is bounded, but tests that construct many sinks accumulate exit listeners | low | verified | add a dispose() that calls process.off('exit', this.onExit) and clearTimeout(this.timer), and invoke it from tests
packages/sidecar/src/debugSink.ts:108	swallowed errors: flush() catch drops buffered lines and dir-mkdir failures silently, so a broken log.dir produces zero on-disk signal | low | verified | emit a one-shot protocol/log notice (or count failures) before dropping, keeping the never-throw contract
packages/sidecar/src/host.ts:80	swallowed errors: killTree catch(() => {}) hides kill failures that callers (e.g. cancellation paths) may depend on to know the process was reaped | low | verified | propagate or at least record the failure; at minimum don't silently resolve on error
packages/protocol/src/index.ts:224	duplication/drift risk: METHOD_REGISTRY repeats every key of CoreRequests by hand; compiler enforces shape but a new method requires two edits | low | verified | derive keys from a single const array (or use Record<keyof CoreRequests, true> via satisfies) so the registry can't drift
packages/webview/src/bridge.ts:218	VS Code bridge onMessage adds a window 'message' listener with no removal; MockBridge keeps an unbounded listener array | low | unverified (not run: runtime webview lifecycle (one Store per webview instance) not exercised in a host) | Hold the listener in a closure, return an unbind from onMessage, and have Store call it on teardown
packages/webview/src/bridge.ts:230	fallback bridge silently no-ops all posts and never receives inbound messages when neither host is present | low | verified | emit a console.warn/assert once in the fallback branch so a mis-wired host fails loudly
packages/webview/src/agentExtra.tsx:35	DEFAULT_CONTEXT (32768) duplicated from @stewart/models; silent drift risk if the core default changes | low | verified | add a cross-check test asserting the mirror equals the models default, or plumb the constant through the bridge
packages/webview/src/App.tsx:27	re-export of fmtElapsed from App adds indirect module coupling; no src consumer of this re-export found | low | unverified (not run: full repo-wide consumer search beyond packages/webview (other packages, hosts, tests)) | import fmtElapsed from ./ChatView.js at use sites and remove the re-export (keep only if a test/host imports it)
packages/webview/src/Composer.tsx:60	module-level mutable WeakMap (appliedInsertSeq) shared across the single Store instance; state lives outside React/prefetch, only keyed by Store identity | low | verified | move the last-applied seq into the Store state or a useRef in Composer (single Store per webview makes this low-risk)
packages/webview/src/Composer.tsx:40	attachFiles fires one async FileReader per file with independent callbacks; if the user removes an image before a slow read lands, addImage can re-append behind the removal (state read inside stale callback) | low | unverified (no runtime test exercising concurrent attach + remove was found in packages/webview/test; behavior traced by reading attachFiles/addImage/removeImage only) | capture the pending index at request time or cancel/ignore late callbacks for removed slots
packages/webview/src/composerController.ts:66	steer() has an unreachable guard: submit() only calls steer when state.busyRunId is truthy, yet steer() re-checks !runId | low | verified | make steer private or assert the runId precondition; keep the defensive check only if steer gains a second caller
packages/webview/src/composerController.ts:88	dead branch: enqueue(f.text.startsWith('/') ? `/${f.text}` : f.text) prepends a second slash for slash text, but slash text can only reach here via the queue path (knownSlash guard) where it is already enqueued with its slash intact | low | unverified (reasoned from the submit() call graph in packages/webview/src/composerController.ts; no test covering slash-text steer failure exists in packages/webview/test) | drop the ternary and enqueue f.text directly, or add a test pinning the intended double-prefix behavior
packages/webview/src/fields.tsx:74	model control implicitly reads sibling field form.channel from any field's form, coupling control rendering to an out-of-band key | low | verified | pass channelId (or a precomputed models list) as an explicit prop to FieldRow instead of reading form.channel
packages/webview/src/integrationsSection.tsx:86	mount effect [] calls store.loadAtlassianStatus() with no cleanup and no idempotency guard; remounts (settings re-entry) refetch, and stale responses are not cancelled | low | unverified (Store.loadAtlassianStatus implementation in packages/webview/src/state.ts was not opened; no unhandled-promise or duplicate-request path was directly checked) | guard in-flight loads in the Store or add a mounted check; low risk since status is a snapshot overwrite
packages/webview/src/items.tsx:74	onClick={ask ?? onRemove} calls onRemove directly when confirmMessage is absent, but onRemove is typed optional; the undefined-call hazard is masked by ItemsSection always passing onRemove | low | verified | make onRemove required on TitleButtons (or guard with onRemove &&) so the optional type cannot be violated by a future caller
packages/webview/src/items.tsx:124	hard-coded field key 'apiKey' in save/toggle (set("apiKey", "")) instead of deriving from fields[].kind === 'secret' | low | verified | iterate secret-kind fields (as itemSecrets already does) and clear those keys explicitly
packages/webview/src/rolesSection.tsx:11	Duplication: QUAL_MIN and the QualView/ModelCapsView structural types mirror the core `models` QUAL_MIN_VERSION/Qual, creating two sources of truth that can drift | low | verified | Have the bridge forward a qualified summary (passed + min-version-checked flag) or share the constant via a protocol-visible type, instead of re-declaring QUAL_MIN in the webview
packages/webview/src/runFinished.ts:38	Dead code: two consecutive blank lines before the Finished type alias | low | verified | Delete the extra blank line at lines 38-39
packages/webview/src/outbox.ts:42	pump() is a public API on Outbox but is only reachable via private methods in this file | low | unverified (no repo-wide grep was run for 'pump(' outside packages/webview/src/outbox.ts (e.g. in state.ts or tests); the only in-file callers are enqueue/edit/remove/retry) | Narrow pump() to private unless external callers exist
packages/webview/src/MessageItem.tsx:27	activityIcon matches tool names with substring includes over a static list, so future tools whose names contain a list key (e.g. 'search') get a misleading glyph | low | unverified (no current AgentSummary tool name containing a list key was confirmed; needs a grep of tool name definitions in the core to verify impact) | Match on exact tool-name keys (or a prefix/word-boundary rule) instead of t.includes(k)
packages/webview/src/SettingsView.tsx:22	dead re-export: looksLikeKey is re-exported but no file imports it from SettingsView; channelExtra.tsx and items.tsx import it directly from fields.tsx | low | verified | remove the export { looksLikeKey } line and its import
packages/webview/src/SetupWizardModel.ts:18	useWizardInputs holds ~10 independent useState values returned as one flat WizardInputs record, spreading surface area for every consumer | low | verified | group related state (edits, eval config, channel selection) into sub-objects or a single useReducer
packages/webview/src/SetupWizardModel.ts:55	buildProposal and apply reach into 8-10 m.* fields each, coupling the action builders to the whole input record | low | verified | pass only the input slices each action needs (recommendArgs input for buildProposal; chosen/secondaries inputs for apply)
packages/webview/src/wizardDeepThink.ts:38	unsafe cast: channel summary `modelCaps` (typed Record<string, unknown>) cast to `{ contextTokens?: unknown }` then re-checked with a `typeof v === 'number'` guard — contract is enforced structurally by hand rather than by the type | low | verified | share a typed accessor (e.g. a `contextTokensOf(channel, model)` helper returning `number | undefined`) in wizardShared.ts so callers don't cast ad hoc; or widen `ChannelSummary.modelCaps` to a typed cap shape in bridge.ts
packages/webview/src/wizardDerived.ts:130	effect dependency `excluded.size` is a lossy signal: a toggle that removes one excluded channel while adding another leaves the size unchanged, so the auto-test effect does not re-run for the newly-included channel (it will test on a later dep change) | low | unverified (requires running the wizard in the webview (toggle two channels so the excluded set size is unchanged) or a hook-level test asserting testChannel fires for the newly included channel; not executed) | depend on a stable signature of the exclusion set, e.g. `[...excluded].sort().join('|')`, mirroring the `enabled.map((c) => c.id).join()` dep on the same line
packages/webview/src/wizardDerived.ts:127	effect omits `store` from deps while calling `store.testChannel`/`store.startProbe` — safe only if the store instance is guaranteed stable across the wizard's lifetime; not enforced anywhere in the code read | low | unverified (requires checking how the store is instantiated/injected in App.tsx and whether it can be re-created while the wizard is open (e.g. on config reload); not traced to a failure case) | add `store` to the dependency arrays, or assert/establish (comment or type) that the store reference is stable for the component's life
packages/webview/src/wizardStep2Discover.tsx:52	`listedItems` returns `smoke.items | {channel,model,state:'queued'}[]` — a union of a fully-typed item and a narrower literal, so consumers re-derive `smokeRan` separately (duplicate of wizardDerived.smokeState logic) and rely on structural compatibility | low | verified | return `SetupProbeItem[]` by mapping pairs to explicit `{ channel, model, state: 'queued' }` typed as `SetupProbeItem` (with reason/attempts defaults omitted only if the type allows), or move the queued fallback into the model hook so the view receives one item type
packages/webview/src/stateHandlers.ts:4	unused import: settledPlan is imported from runFinished.js but never referenced in this file (runFinished.ts uses it internally itself) | low | verified | remove settledPlan from the import list
packages/webview/src/stateReplies.ts:135	stale/misleading comment: onBypass is documented as 'The session wrote channels.yaml (or refused): show any error and refresh the config...' which describes onChannelResult, not bypass handling | low | verified | replace with a doc comment describing the actual behavior: latch bypass state and auto-approve pending approvals on enable
packages/webview/src/stateReplies.ts:179	onSidecarReady unconditionally resets questions/approvals/refreshBusy/busyRunId when the sidecar link re-establishes, discarding any in-flight UI state from the previous connection | low | unverified (run the webview test suite (pnpm -r test in packages/webview) or add a sidecar.ready-after-pending-question test to confirm the reset is intended, not a data-loss path) | confirm with a test that an intentional restart must clear these fields (if so, document the contract in the comment); otherwise guard the reset so a flaky reconnect does not wipe pending questions
packages/webview/src/stateReplies.ts:188	error reply handler appends a system item to the transcript for every {type:'error'} message with no rate limit or dedup — a chatty error source can flood the items array (unbounded growth) | low | unverified (inspect core/sidecar error emission to see whether repeated {type:'error'} messages are possible for one condition, and check whether items growth is bounded elsewhere) | collapse consecutive identical error messages, or suppress the item append when an identical last-error item already exists
packages/webview/src/state.ts:22	Store class is 327 LOC with 49 methods; most are thin bridge.post forwards, but a few (requalifyAll, setupApply, answer, mutateAssistant) mix state, posting and sequencing logic in one file | low | verified | acceptable as-is; if it keeps growing, split domain groups (setup wizard, atlassian, models/qualify) into Store extension objects like the existing handlers/queue/composer controllers
packages/webview/src/stateTypes.ts:145	inline import type `import("./bridge.js").CatalogInfo` inside the State interface instead of a top-level import, inconsistent with the other bridge types imported at line 2 | low | verified | add CatalogInfo to the existing top-level import from ./bridge.js and reference it directly
packages/webview/src/skillsSection.tsx:63	NewSkill recomputes existing={skills.map((s) => s.id)} and passes a fresh array every render, forcing NewSkillForm to re-render on any parent change | low | unverified (profile render behavior or add a shallow-render test; perf impact is unlikely at typical skill counts) | memoize the id list (useMemo over skills) or pass the skills array and compute `existing` inside NewSkill's render only when needed
packages/webview/src/wizardStep4DeepThink.tsx:53	option-list mismatch: EffortSelect renders only EFFORTS values while AgentSelect includes a hidden-value 'auto' option; selecting the hidden value sets a non-EFFORT agentId, and the effort select can write agentId=undefined | low | unverified (UI runtime behavior not executed; needs a Preact render test or manual webview walkthrough to confirm the select can actually reach the hidden 'auto' value) | derive both selects' option sets from one shared source, or filter candidates for the hidden 'auto' agentId in AgentSelect
scripts/check-functions.mjs:104	duplicated walk()/SKIP directory-walk helper and isMain idiom (also in check-boundaries.mjs:69 and :112); the two SKIP sets differ silently ('.gradle' only in check-boundaries, 'spec' exclusion only in check-functions) | low | unverified (drift impact not exercised; no test compares the two walk implementations) | extract a shared src-walk helper (e.g. proposed: scripts/lib/walk.mjs) with the SKIP list parameterized
scripts/check-boundaries.mjs:74	test/d.ts exclusion regex '\.(test|d)\.ts$' does not cover .tsx files while the file matcher SRC admits .tsx; any *.test.tsx or *.d.tsx under a src dir would be scanned | low | verified | use a single exclusion regex '\.(test|spec|d)\.(ts|tsx)$' like check-functions.mjs:110
scripts/check-functions.mjs:115	main() is a multi-mode CLI dispatcher (--init/--update/--report/default) with 15 branches; acceptable at 40 lines but the largest function in scope | low | unverified (size trend not measured; check-functions self-scan with a future larger main would flag it) | split into small per-mode handlers if more flags are added
scripts/new-module.mjs:21	devDependency versions (typescript 5.9.3, vitest 3.2.4, @types/node 22.19.0) are hardcoded in the scaffold; each bump requires editing the script | low | verified | read the versions from an existing module manifest (e.g. modules/protocol/package.json) or scripts/layers.json-adjacent config at scaffold time
scripts/run-vitest.mjs:43	silent fallback: when no nvm node >= 20 exists, pickNode returns best?.bin ?? process.execPath without warning, so a too-old node can be used and vitest failures become confusing | low | verified | console.warn when the returned node major < 20 or no nvm node was found
scripts/sync-tsrefs.mjs:28	unguarded JSON.parse of every package.json/tsconfig.json; a malformed manifest aborts the whole sync/check with a raw SyntaxError and no file context | low | verified | wrap parse in try/catch and rethrow with the manifest path in the message (same treatment for the tsconfig parse at line 49)