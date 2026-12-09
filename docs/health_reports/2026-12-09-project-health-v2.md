Scope: project · Mode: issues · Checked: 395 files / 35669 LOC · Not checked: 0
Overall: 9.7/10 (Green)
Coverage: complete (395/395 scopes)
Measured (lexical scan, approximate): 395 files / 35669 LOC · functions 3429 · branches >10: 48, >15: 22 · fn lines >60: 1, >120: 1 · nesting >=4: 7, >=5: 2 · files >500 lines: 1, >1000: 0 · suppressions: 5 · not measured: 0
Project checks:
- IDE diagnostics: pass — `GetProblems(hosts/jetbrains/src/main/kotlin/com/adb/stewart)` — No errors/warnings reported for the package containing all 8 declared files.
- Dead-symbol search (inboundObserver): pass — `Search(query="inboundObserver", path="hosts/jetbrains")` — StewartProjectService.inboundObserver is read in production (line 237) and exercised in AddSelectionToChatActionTest.kt — not dead code.
- CodeMetrics lexical scan: pass — `CodeMetrics(files=[8 declared .kt])` — 905 LOC total, 69 functions; 1 function >10 branches (ensureStarted), 0 >15; 0 functions >60 lines; max depth 2; 0 files >500 lines; 0 suppressions.
- typecheck (Kotlin compile): denied — `./gradlew :compileKotlin --offline` — RunTerminal was rejected for the read-only auditor role; typecheck not observed, result unverified
- unit tests (JetBrains): denied — `./gradlew test koverVerify` — RunTerminal rejected for read-only auditor role; not observed
- module boundary / layer gates: not run — `pnpm check:layers` — out of scope for this Kotlin-only file audit
- IDE diagnostics (scoped source tree): pass — `GetProblems hosts/jetbrains/src/main/kotlin/com/adb/stewart` — no problems reported
- JetBrains compile/typecheck gate: denied — `cd hosts/jetbrains && ./gradlew compileKotlin` — run terminal in read-only auditor role rejected the command; compile status not observed
- JetBrains unit tests: not run — `cd hosts/jetbrains && ./gradlew test` — test suite (ProcessRegistryTest, HostRequestHandlerTest, EnvTest, ProjectPathsTest) exists and covers the flagged logic, but was not executed in this role
- CodeMetrics scan: pass — `CodeMetrics on the 8 scope files` — 619 LOC, 84 functions; no function >42 lines, max nesting 2, 0 suppressions
- typecheck (IDE diagnostics): pass — `GetProblems hosts/vscode/src` — no problems reported
- unit tests: denied — `cd hosts/vscode && ./node_modules/.bin/vitest run` — RunTerminal denied by read-only auditor role (test runners write caches); test code was read as static evidence instead
- coverage gate: denied — `cd hosts/vscode && ./node_modules/.bin/vitest run --coverage` — denied by read-only role; vitest.config.ts thresholds are lines 90 / branches 80 with src/extension.ts and src/host.ts excluded (justified: vscode-API adapters tested via hosts/vscode/test/vscode.stub.ts)
- IDE diagnostics (tsserver): pass — `GetProblems modules/atlassian/src` — no problems reported for the module's src
- typecheck: denied — `./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit (cwd modules/atlassian)` — auditor read-only role denied the RunTerminal invocation; tsc binary exists at modules/atlassian/node_modules/.bin/tsc
- tests (vitest): not run — `./node_modules/.bin/vitest run (cwd modules/atlassian)` — 15 test files exist under modules/atlassian/test covering every scoped file; execution would have been denied under the read-only role, so left unexecuted
- coverage gate (90% lines / 80% branches): not run — `./node_modules/.bin/vitest run --coverage (cwd modules/atlassian)` — thresholds confirmed in modules/atlassian/vitest.config.ts; not executed
- typecheck: not run — `pnpm -r typecheck` — File audit (score + issues), not a project-checks gate task; no build/typecheck was executed. Import targets and signatures were read manually instead.
- tests: not run — `pnpm -r test` — File audit; no tests were executed, so behavioral findings above are read-only inferences.
- boundaries/limits: not run — `pnpm check:boundaries` — All 8 files are well under the 300-line soft limit (max 102); check:layers/cycles not run.
- typecheck (tsc --noEmit) for modules/config and modules/context: denied — `cd modules/config && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit; cd modules/context && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal was rejected for the read-only auditor role ('command ... is not allowed for read-only role auditor'); typecheck could not be executed in this session
- CodeMetrics lexical scan of the 8 in-scope files: pass — `CodeMetrics(modules/config/src/{roleMigrate,schema,store,userDir}.ts, modules/config/vitest.config.ts, modules/context/src/{api,images,mentions}.ts)` — 442 LOC total; 0 functions >60 lines, 0 branches >10, max nesting 2, 0 suppressions; every file under the 300-line softAllow gate
- dead-export / consumer trace (search for all in-scope exports): pass — `Search(SelfWriteGuard|hashContent|normalizeImages|expandMentions|migrateRoleChain)` — all exports consumed: SelfWriteGuard+hashContent in packages/core/src/core.ts and handlers/util.ts; normalizeImages+expandMentions in packages/core/src/handlers/chat.ts; migrateRoleChain wired as z.preprocess at modules/config/src/schema.ts:85; no dead symbols
- typecheck: denied — `cd modules/engines && tsc -p tsconfig.json --composite false --noEmit` — RunTerminal is not allowed for the read-only auditor role
- ide-diagnostics: pass — `GetProblems modules/engines/src` — no problems reported
- typecheck (@stewart/engines): denied — `tsc -p modules/engines/tsconfig.json --composite false --noEmit` — shell tooling invocations are not permitted for the read-only auditor role
- tests (@stewart/engines): denied — `vitest run -c modules/engines/vitest.config.ts` — shell tooling invocations are not permitted for the read-only auditor role
- coverage gate (>=90% line / >=80% branch): denied — `pnpm test:coverage` — not executed; no coverage evidence gathered
- boundary/layer/cycle gates: denied — `pnpm check:layers && pnpm check:boundaries && pnpm check:cycles` — not executed; file sizes are all well under the 300-line soft limit per CodeMetrics
- check:layers: pass — `node scripts/check-layers.mjs` — 21 modules ok (exit 0)
- check:boundaries: pass — `node scripts/check-boundaries.mjs` — 1 known baseline violation, 0 new, 0 fixed (exit 0); size warnings only (>300 lines) for probe.ts, protocol index.ts, webview state.ts
- check:tsrefs: pass — `node scripts/sync-tsrefs.mjs --check` — all tsconfig references in sync (exit 0)
- check:docs: pass — `node scripts/check-docs.mjs` — ok (v3.2.4, 21 modules) (exit 0)
- check:functions: pass — `node scripts/check-functions.mjs` — function limits ok, 0 baselined offenders (exit 0)
- check:cycles: pass — `npx depcruise modules/*/src packages/*/src --config .dependency-cruiser.cjs` — no dependency violations (325 modules, 786 dependencies) (exit 0)
- pnpm -r build: pass — `PATH=~/.nvm/versions/node/v22.23.2/bin:$PATH pnpm -r build` — 27 of 28 workspace projects built (exit 0)
- pnpm -r typecheck: pass — `PATH=~/.nvm/versions/node/v22.23.2/bin:$PATH pnpm -r typecheck` — 27 of 28 projects typechecked (exit 0)
- pnpm -r test: pass — `PATH=~/.nvm/versions/node/v22.23.2/bin:$PATH pnpm -r test` — all TS vitest suites passed across workspace (exit 0)
- pnpm test:coverage: pass — `PATH=~/.nvm/versions/node/v22.23.2/bin:$PATH pnpm test:coverage` — coverage per package meets >=90% line / >=80% branch (exit 0)
- ./gradlew test koverVerify buildPlugin: pass — `./gradlew test koverVerify buildPlugin --console=plain` — BUILD SUCCESSFUL in 36s; :test, :koverVerify, :buildPlugin all succeeded (e2e excluded, needs display/xvfb)
- e2e (JetBrains): not run — `./gradlew test -Pe2e` — skipped: requires display/xvfb, not trivially safe in this environment
- CodeMetrics lexical scan: pass — `CodeMetrics on the 8 scope files` — 880 LOC total; no fn >60 lines, no branches >10, max nesting depth 2, zero suppressions
- IDE diagnostics (typecheck): pass — `GetProblems on modules/engines and modules/interaction` — no problems reported in either package
- Package tests: not run — `pnpm test (not executed)` — RunTerminal is not allowed in the read-only auditor role; no test outcome observed
- Package typecheck (tsc): not run — `tsc -p tsconfig.json --noEmit (not executed)` — RunTerminal denied for the auditor role; GetProblems used as a substitute and reported clean
- kernel typecheck: not run — `tsc -p modules/kernel/tsconfig.json --noEmit` — shell execution denied by read-only auditor role
- interaction typecheck: not run — `tsc -p modules/interaction/tsconfig.json --noEmit` — shell execution denied by read-only auditor role
- kernel tests: not run — `pnpm --dir modules/kernel test` — shell execution denied by read-only auditor role
- interaction tests: not run — `pnpm --dir modules/interaction test` — shell execution denied by read-only auditor role
- IDE diagnostics: pass — `GetProblems (workspace)` — no diagnostics reported for any of the 8 scoped files
- unit tests (modules/permissions): denied — `cd modules/permissions && ./node_modules/.bin/vitest run` — read-only auditor role blocks test runners (write caches); stale coverage artifacts in modules/permissions/coverage indicate a prior successful run but results are unverified
- unit tests (modules/roles-skills): denied — `cd modules/roles-skills && ./node_modules/.bin/vitest run` — read-only auditor role blocks test runners; coverage artifacts exist but results are unverified
- typecheck (modules/permissions): denied — `cd modules/permissions && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — command not allowed for read-only role; IDE diagnostics for modules/permissions/src report no problems
- typecheck (modules/roles-skills): denied — `cd modules/roles-skills && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — command not allowed for read-only role; IDE diagnostics for modules/roles-skills/src report no problems
- dead-symbol scan (isScratchPath, resolveActiveLead): pass — `Search repo-wide` — both symbols are consumed (isScratchPath in grants.test via api.ts; resolveActiveLead in chain.ts and roleWindow.ts); no dead exports found in scope
- IDE diagnostics (roles-skills, session): pass — `GetProblems modules/roles-skills/src, modules/session/src` — no problems reported for either module's src tree
- typecheck roles-skills: denied — `cd modules/roles-skills && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal not allowed for read-only auditor role; IDE diagnostics clean
- typecheck session: denied — `cd modules/session && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal not allowed for read-only auditor role; IDE diagnostics clean
- tests roles-skills + session: not run — `vitest run (per package)` — terminal denied; committed coverage reports (modules/roles-skills/coverage, modules/session/coverage) show src/roleWindow.ts, src/skills.ts, src/roles.ts, src/changedMerge.ts and src/child.ts executing with thresholds lines>=90 branches>=80 in vitest.config.ts
- CodeMetrics lexical scan: pass — `CodeMetrics modules/session/src/{handover,healthJobs,heavyAgent,history,lead,persist,plan,planDrive}.ts` — 8 files / 776 LOC; no fn >60 lines, no branches >10, no nesting >=4, 0 suppressions; largest file history.ts 243 LOC
- typecheck / tests (project gates): not run — `pnpm -r typecheck / cd modules/session && vitest run` — read-only file audit; not run by design (a prior auditor run recorded vitest denied for this role on 2026-12-09)
- typecheck: denied — `cd modules/session && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — RunTerminal denied for read-only auditor role
- tests: denied — `cd modules/session && ./node_modules/.bin/vitest run test/citeRepair.test.ts test/diffArgs.test.ts test/compact.test.ts test/childLimits.test.ts` — test runner denied to read-only auditor role (delegates to tester); checked-in modules/session/coverage reports show the functions and most branches were exercised in a previous run
- typecheck (setup): denied — `cd modules/setup && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — run denied for read-only auditor role (no shell access); code read and metrics taken instead
- typecheck (session): denied — `cd modules/session && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — run denied for read-only auditor role (no shell access)
- unit tests (setup): denied — `cd modules/setup && ./node_modules/.bin/vitest run` — run denied for read-only auditor role; committed coverage report in modules/setup/coverage/ shows recent test execution for these files but was not re-run
- module boundaries: not run — `pnpm check:boundaries` — manual size check: all 8 files well under the 300-line soft limit (max 171), no forbidden patterns observed
- typecheck: denied — `cd modules/setup && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — read-only auditor role cannot execute build/typecheck commands
- tests: denied — `cd modules/setup && ./node_modules/.bin/vitest run` — read-only auditor role cannot execute test runner (writes caches); delegate to tester
- ide-diagnostics: pass — `GetProblems(modules/setup/src)` — no problems reported
- export-consumption: pass — `Search mergeEscalationIntoSettings / recommendAssignments / SetupSession` — exports consumed by packages/core/src/handlers/setup.ts, api.ts re-exports, and test/*.test.ts files
- typecheck (modules/tools): denied — `pnpm typecheck (tsc -p modules/tools/tsconfig.json --noEmit)` — The read-only auditor role rejected the tsc invocation ('not allowed for read-only role auditor'); no compiler verification of the 8 files was performed
- unit tests (modules/tools): not run — `pnpm test (vitest run in modules/tools)` — RunTerminal shell commands beyond read-only git/grep are blocked for this role; findings were verified by code reading and cross-references instead
- lexical metrics (CodeMetrics): pass — `CodeMetrics on the 8 declared files` — 880 LOC, 76 functions; 0 functions >60 lines, 0 branches >10, 0 nesting >=4, 0 suppressions; largest file 284 lines (types.ts)
- dead-code / consumer cross-reference: pass — `Search for exports (checkReadOnlyCommand, roleIsReadOnly, PATH_TOOLS, TOOL_ALIASES, locEntry, IMAGE_LIMITS, ctx.projected) across modules` — All exports in the 8 files have consumers (api.ts re-exports, nativeToolExec.ts reads ctx.projected, engines/fakeCall.ts uses TOOL_ALIASES); no dead symbols found in scope
- run fixture tests to confirm planted failures: denied — `node --test packages/evals/fixture/base/test/range.test.js` — RunTerminal denied for read-only auditor role; bug behavior confirmed by code reading against tasks.ts expectations instead
- package typecheck: denied — `cd packages/evals && tsc -p tsconfig.json --composite false --noEmit` — RunTerminal is not permitted for the read-only auditor role; IDE diagnostics (GetProblems on packages/evals/src) reported no issues
- package tests (vitest): not run — `cd packages/evals && vitest run` — Read-only role: no test execution; test files (infra.test.ts, qualify.test.ts, tasks.test.ts) were read and map to the audited modules
- CodeMetrics lexical scan (8 files): pass — `CodeMetrics` — 913 LOC total; 75 functions; 0 functions >60 lines; 0 files >500 lines; 0 nesting >=4; 0 suppressions
- Typecheck/IDE diagnostics: pass — `GetProblems packages/evals/src` — no problems reported for packages/evals/src
- Unit tests (fresh run): denied — `cd packages/evals && ./node_modules/.bin/vitest run` — read-only auditor role may not run test runners (write caches); verification fell back to code reads plus checked-in coverage report
- Coverage evidence: pass — `read packages/evals/coverage/clover.xml` — grade.ts 64/64 stmts 58/58 cond; instances.ts 54/54 30/30; run.ts 104/104 stmts 45/49 cond; runner.ts 93/105 stmts 61/64 cond (startCore lines 120-131 all count=0); report.ts and main.ts sections consistent with findings. Report staleness not verifiable without re-running vitest
- evals: tests+coverage: denied — `cd packages/evals && ./node_modules/.bin/vitest run` — test runners write caches and are blocked for the read-only auditor role; verified instead via committed v8 coverage: packages/evals/coverage/clover.xml (2026-12-09) 1290/1328 statements, 644/679 conditionals, 145/156 methods; tasks.ts reference solutions covered by packages/evals/test/tasks.test.ts (read in full)
- protocol: tests+coverage: denied — `cd packages/protocol && ./node_modules/.bin/vitest run` — test runners blocked for read-only role; verified via packages/protocol/coverage/clover.xml (2026-12-09): 170/170 statements, 3/3 conditionals, 1/1 method
- sidecar: tests+coverage: denied — `cd packages/sidecar && ./node_modules/.bin/vitest run` — test runners blocked for read-only role; verified via packages/sidecar/coverage/clover.xml (2026-12-09): 339/344 statements, 133/149 conditionals, 53/64 methods; killTree/exit-path branches (host.ts:82, :69) show zero hit-counts in coverage-final.json
- evals: typecheck: denied — `cd packages/evals && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — tsc blocked for read-only auditor role; fresh typecheck not performed (committed coverage shows tests ran 2026-12-09)
- protocol: typecheck: denied — `cd packages/protocol && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — tsc blocked for read-only auditor role; fresh typecheck not performed
- sidecar: typecheck: denied — `cd packages/sidecar && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — tsc blocked for read-only auditor role; fresh typecheck not performed
- IDE diagnostics: pass — `GetProblems packages/webview/src (and Composer.tsx)` — no problems reported for the workspace or the scope files
- typecheck: denied — `cd packages/webview && ./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` — Node execution denied for the read-only auditor role; typecheck not run
- unit tests: denied — `cd packages/webview && ./node_modules/.bin/vitest run` — RunTerminal rejected for the read-only role; not observed to pass or fail
- package tests: denied — `cd packages/webview && ./node_modules/.bin/vitest run` — Node execution is not permitted for the read-only auditor role (RunTerminal refused `node -e`), so the webview suite could not be executed; committed coverage artifacts exist at packages/webview/coverage but their freshness is unknown
- lexical metrics (CodeMetrics): pass — `CodeMetrics over the 8 declared files` — 8 files / 1104 LOC; 1 function >10 branches (onPlanSettled, 20) which is also the >15 one; no function >60 lines, no nesting >=4, no suppressions, no file >500 lines
- check:layers: not run — `pnpm run check:layers (node scripts/check-layers.mjs)` — read-only auditor role denied script execution; logic read instead (scripts/check-layers.mjs:10-28, 50-66); CI runs it at .github/workflows/ci.yml:25
- check:docs: not run — `pnpm run check:docs (node scripts/check-docs.mjs)` — read-only auditor role denied script execution; checkDocs read instead (scripts/check-docs.mjs:9-29); CI runs it at .github/workflows/ci.yml:29
- check:functions: not run — `pnpm run check:functions (node scripts/check-functions.mjs)` — read-only auditor role denied script execution; baseline scripts/functions.baseline.json is currently {} and limits in scripts/functions.json are lines<=40 complexity<=10 depth<=3 params<=4; CI runs it at .github/workflows/ci.yml:30
- check:cycles: not run — `pnpm run check:cycles (depcruise)` — read-only auditor role denied script execution; CI runs it at .github/workflows/ci.yml:27
- gen-update-feed unit test: not run — `node --test scripts/gen-update-feed.test.mjs` — read-only auditor role denied script execution; test contents read (scripts/gen-update-feed.test.mjs:7-39) and consistent with the implementation
Red files:
- hosts/vscode/webview/webview.js 6/10 (139 LOC)
modules/atlassian/src/tools.ts	663	9/10 Yellow
packages/webview/src/state.ts	327	9.7/10 Green
modules/setup/src/probe.ts	308	10/10 Green
packages/protocol/src/index.ts	307	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartProjectService.kt	299	9.1/10 Yellow
modules/toolcall-format/src/shimParser.ts	290	9.7/10 Green
modules/engines/src/claudeCode.ts	289	9.5/10 Green
modules/session/src/child.ts	287	10/10 Green
modules/session/src/compact.ts	287	9/10 Yellow
modules/tools/src/types.ts	284	9.2/10 Yellow
packages/webview/src/Composer.tsx	283	9.7/10 Green
modules/session/src/session.ts	281	9.4/10 Yellow
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt	279	8.9/10 Green
packages/core/src/handlers/setup.ts	274	9.2/10 Yellow
packages/webview/src/stateHandlers.ts	274	8.8/10 Green
modules/code-health/src/types.ts	267	10/10 Green
modules/setup/src/recommend.ts	265	9/10 Green
modules/tasks/src/checks.ts	262	10/10 Green
modules/session/src/taskRun.ts	261	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewRouter.kt	257	8.9/10 Yellow
modules/channels/src/registry.ts	257	10/10 Green
modules/setup/src/session.ts	256	9/10 Green
packages/webview/src/bridge.ts	253	9/10 Green
packages/core/src/core.ts	250	9.7/10 Green
modules/session/src/history.ts	243	10/10 Green
packages/webview/src/markdown.tsx	241	9.7/10 Green
modules/setup/src/modelSync.ts	236	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/WorkspaceFiles.kt	235	8.8/10 Green
modules/channels/src/openai.ts	235	10/10 Green
modules/session/src/plan.ts	233	10/10 Green
packages/webview/src/rolesSection.tsx	232	8.8/10 Yellow
hosts/vscode/src/host.ts	231	9.4/10 Yellow
packages/core/src/handlers/models.ts	227	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarSupervisor.kt	224	9.2/10 Green
modules/engines/src/nativeModel.ts	220	10/10 Green
packages/webview/src/stateReplies.ts	219	9.7/10 Green
packages/webview/src/SettingsView.tsx	217	9.7/10 Green
modules/atlassian/src/client.ts	216	10/10 Green
modules/toolcall-format/src/jsonRepair.ts	211	9.7/10 Green
packages/webview/src/items.tsx	211	10/10 Green
modules/channels/src/ollama.ts	205	10/10 Green
packages/core/src/handlers/config.ts	203	9.4/10 Yellow
modules/tools/src/fsWrite.ts	200	10/10 Green
modules/business-policy/src/secretScan.ts	199	9.7/10 Green
modules/atlassian/src/jira.ts	198	10/10 Green
modules/toolcall-format/src/tagParsers.ts	198	10/10 Green
packages/webview/src/SetupWizardResult.tsx	198	10/10 Green
modules/code-health/src/scanFunctions.ts	197	9.7/10 Green
modules/engines/src/nativeLoop.ts	197	10/10 Green
packages/evals/src/tasks.ts	195	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/rpc/Link.kt	193	9.1/10 Green
modules/tasks/src/citeChecks.ts	193	10/10 Green
modules/setup/src/smoke.ts	190	10/10 Green
packages/webview/src/ChatView.tsx	190	9.7/10 Green
packages/webview/src/stateTypes.ts	189	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt	185	8.8/10 Yellow
modules/engines/src/nativeToolExec.ts	185	10/10 Green
packages/webview/src/MessageItem.tsx	185	10/10 Green
modules/roles-skills/src/defaults/roles.ts	177	9.7/10 Green
modules/tasks/src/changes.ts	177	10/10 Green
modules/config/src/schema.ts	176	9.4/10 Yellow
modules/kernel/src/testing.ts	175	10/10 Green
modules/channels/src/stream.ts	174	9.7/10 Green
modules/setup/src/bench.ts	171	10/10 Green
packages/webview/src/agentExtra.tsx	171	9/10 Green
modules/tools/src/projectPaths.ts	169	9.2/10 Yellow
packages/core/src/handlers/integrations.ts	166	10/10 Green
modules/atlassian/src/credentials.ts	163	10/10 Green
modules/channels/src/claude/nodeSpawn.ts	163	9.7/10 Green
modules/interaction/src/interaction.ts	163	9.7/10 Green
packages/evals/src/kit.ts	162	9.7/10 Green
packages/evals/src/swebench/logParsers.ts	162	10/10 Green
modules/permissions/src/shell.ts	160	9.7/10 Green
modules/setup/src/assign.ts	160	10/10 Green
packages/evals/src/runner.ts	159	9/10 Yellow
modules/session/src/sessionTurn.ts	157	9.4/10 Yellow
modules/code-health/src/scan.ts	155	10/10 Green
packages/core/src/handlers/setupProbe.ts	155	9.7/10 Green
hosts/vscode/src/extension.ts	154	9.7/10 Green
packages/webview/src/wizardStep2Discover.tsx	153	10/10 Green
modules/channels/src/claude/adapter.ts	152	9.7/10 Green
packages/evals/src/swebench/run.ts	151	9.2/10 Yellow
packages/webview/src/SetupWizardViews.tsx	150	10/10 Green
modules/session/src/turnState.ts	148	9.7/10 Green
modules/roles-skills/src/defaults/skills.ts	147	10/10 Green
modules/tools/src/policy.ts	146	9.2/10 Yellow
scripts/check-functions.mjs	146	7/10 Yellow
modules/setup/src/setupContext.ts	144	10/10 Green
modules/engines/src/mcp.ts	143	9.4/10 Yellow
modules/toolcall-format/src/callAttr.ts	143	9.4/10 Yellow
modules/setup/src/assignScore.ts	142	10/10 Green
packages/webview/src/wizardDerived.ts	142	10/10 Green
modules/atlassian/src/storage-xml.ts	140	10/10 Green
hosts/vscode/webview/webview.js	139	6/10 Red
packages/webview/src/composerController.ts	134	10/10 Green
scripts/analyze-debug-log.mjs	133	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/StewartPanel.kt	132	9.4/10 Yellow
modules/atlassian/src/storage.ts	132	10/10 Green
modules/setup/src/draftChannels.ts	132	10/10 Green
packages/core/src/handlers/util.ts	132	9.7/10 Green
modules/atlassian/src/adf-md.ts	131	10/10 Green
modules/kernel/src/ports.ts	131	10/10 Green
modules/atlassian/src/confluence.ts	130	10/10 Green
packages/webview/src/wizardStep1Parts.tsx	130	10/10 Green
modules/channels/src/service.ts	128	10/10 Green
modules/ledger/src/ledger.ts	127	9.7/10 Green
modules/tools/src/fsRead.ts	127	10/10 Green
hosts/vscode/src/routes.ts	126	9.7/10 Green
modules/engines/src/claudeLines.ts	126	9.7/10 Green
modules/setup/src/conformanceShared.ts	126	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt	124	8.8/10 Yellow
modules/setup/src/conformanceClaude.ts	124	10/10 Green
modules/setup/src/probeTypes.ts	123	10/10 Green
packages/sidecar/src/rpc.ts	123	8/10 Yellow
modules/roles-skills/src/chain.ts	122	10/10 Green
packages/evals/src/qualify.ts	122	10/10 Green
packages/evals/src/nodeHost.ts	120	10/10 Green
modules/engines/src/claudeComplete.ts	119	9.7/10 Green
packages/sidecar/src/host.ts	119	9.7/10 Green
packages/sidecar/src/debugSink.ts	118	9.7/10 Green
modules/atlassian/src/types.ts	116	10/10 Green
modules/roles-skills/src/skills.ts	116	10/10 Green
modules/tasks/src/plan.ts	114	10/10 Green
modules/config/src/loader.ts	113	10/10 Green
modules/permissions/src/permissions.ts	112	9.4/10 Yellow
packages/core/src/handlers/qualify.ts	112	9.5/10 Green
modules/atlassian/src/adf.ts	110	9.7/10 Green
modules/setup/src/rank.ts	110	10/10 Green
packages/webview/src/outbox.ts	110	10/10 Green
packages/webview/src/fields.tsx	106	10/10 Green
packages/webview/src/RoleEditorForm.tsx	106	10/10 Green
modules/setup/src/conformance.ts	104	10/10 Green
packages/evals/src/swebench/docker.ts	104	9.5/10 Green
packages/webview/src/integrationsSection.tsx	104	10/10 Green
scripts/check-boundaries.mjs	104	10/10 Green
packages/core/src/handlers/chat.ts	103	10/10 Green
modules/business-policy/src/project.ts	102	9.5/10 Green
packages/webview/src/skillsSection.tsx	102	10/10 Green
packages/evals/src/swebench/main.ts	101	9.5/10 Green
modules/tasks/src/changesManifest.ts	100	10/10 Green
modules/slash/src/commands/init.ts	99	10/10 Green
modules/atlassian/src/createmeta.ts	98	9.7/10 Green
modules/session/src/taskEvents.ts	98	9.7/10 Green
modules/session/src/taskTypes.ts	98	10/10 Green
modules/kernel/src/procStart.ts	97	10/10 Green
packages/core/src/handlers/channelProbe.ts	97	10/10 Green
modules/roles-skills/src/defaults/pipelineSkills.ts	96	10/10 Green
packages/webview/src/wizardStep1Channels.tsx	96	10/10 Green
modules/code-health/src/metrics.ts	95	10/10 Green
packages/webview/src/SetupWizardModel.ts	94	9.7/10 Green
modules/engines/src/types.ts	93	10/10 Green
modules/setup/src/cascade.ts	93	10/10 Green
modules/tasks/src/checkTypes.ts	93	10/10 Green
scripts/complexity-scan.mjs	93	8.4/10 Yellow
modules/models/src/caps.ts	92	9.7/10 Green
modules/tools/src/fsSearch.ts	92	10/10 Green
packages/webview/src/wizardApply.ts	92	10/10 Green
packages/webview/src/runFinished.ts	92	10/10 Green
scripts/bundle-node.mjs	92	10/10 Green
modules/kernel/src/shellEnv.ts	91	10/10 Green
modules/session/src/sessionTools.ts	91	9.4/10 Yellow
packages/evals/src/main.ts	91	10/10 Green
packages/evals/src/swebench/grade.ts	91	10/10 Green
modules/business-policy/src/sanitize.ts	90	9.5/10 Green
modules/engines/src/exploreGuard.ts	90	10/10 Green
modules/session/src/healthJobs.ts	90	10/10 Green
modules/session/src/planDrive.ts	90	10/10 Green
packages/webview/src/wizardStep3Evaluator.tsx	90	10/10 Green
packages/webview/src/wizardStep4DeepThink.tsx	89	10/10 Green
modules/permissions/src/grants.ts	88	9.7/10 Green
modules/business-policy/src/secretKeys.ts	87	9.5/10 Green
modules/setup/src/recommendPrompt.ts	85	10/10 Green
modules/engines/src/claudePolicy.ts	84	9.7/10 Green
modules/channels/src/types.ts	83	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewResources.kt	82	9/10 Yellow
modules/diagnostics/src/debug.ts	80	9.5/10 Green
modules/engines/src/claudePost.ts	80	9.7/10 Green
modules/kernel/src/glob.ts	80	9.5/10 Green
scripts/sync-tsrefs.mjs	80	10/10 Green
modules/setup/src/probeDrain.ts	79	10/10 Green
modules/tools/src/process.ts	79	9.2/10 Yellow
packages/webview/src/wizardShared.ts	79	9.7/10 Green
modules/business-policy/src/check.ts	78	9.5/10 Green
modules/models/src/profile.ts	78	9.7/10 Green
modules/setup/src/assignTypes.ts	78	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeLocator.kt	77	9.8/10 Green
modules/context/src/mentions.ts	77	10/10 Green
modules/channels/src/openaiReasoning.ts	75	10/10 Green
modules/engines/src/functionRun.ts	75	10/10 Green
modules/engines/src/loopGuard.ts	75	10/10 Green
packages/core/src/handlers/configCascade.ts	75	10/10 Green
packages/evals/src/swebench/report.ts	74	10/10 Green
modules/atlassian/src/api.ts	73	10/10 Green
modules/kernel/src/events.ts	73	9.2/10 Green
modules/business-policy/src/rules/privacy.ts	72	9.5/10 Green
modules/setup/src/smokeClaude.ts	72	10/10 Green
packages/webview/src/channelExtra.tsx	72	10/10 Green
packages/evals/src/swebench/instances.ts	71	10/10 Green
modules/session/src/taskVerify.ts	70	9.7/10 Green
modules/session/src/planOps.ts	69	9.7/10 Green
packages/core/src/handlers/types.ts	69	10/10 Green
packages/sidecar/src/server.ts	69	9/10 Yellow
modules/session/src/childLimits.ts	68	9.7/10 Green
packages/webview/src/settingsEditor.tsx	68	9/10 Yellow
scripts/check-layers.mjs	68	10/10 Green
modules/business-policy/src/secretRender.ts	67	9.7/10 Green
modules/channels/src/claude/claudeProbe.ts	67	9.4/10 Yellow
modules/tools/src/codeMetrics.ts	67	10/10 Green
modules/tools/src/media.ts	66	9.5/10 Green
packages/core/src/probeLoop.ts	66	10/10 Green
scripts/run-vitest.mjs	66	9.7/10 Green
packages/webview/src/wizardDeepThink.ts	64	10/10 Green
hosts/vscode/src/procRun.ts	63	10/10 Green
modules/session/src/functionTask.ts	63	9.5/10 Green
modules/setup/src/sessionTypes.ts	62	10/10 Green
packages/core/src/handlers/modelsCaps.ts	61	9.5/10 Green
packages/evals/src/results.ts	61	10/10 Green
packages/evals/src/workspace.ts	61	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/Diagnostics.kt	60	9.7/10 Green
modules/engines/src/policyNotice.ts	59	10/10 Green
modules/engines/src/readGuard.ts	59	10/10 Green
modules/catalog/src/catalog.ts	56	9.7/10 Green
modules/session/src/usage.ts	56	10/10 Green
modules/tasks/src/commandChecks.ts	56	10/10 Green
modules/atlassian/src/format.ts	55	10/10 Green
modules/config/src/userDir.ts	54	9.4/10 Yellow
modules/roles-skills/src/distinct.ts	53	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/SidecarWiring.kt	52	9.8/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/UserConfigDir.kt	51	8.8/10 Yellow
modules/roles-skills/src/roleWindow.ts	51	10/10 Green
modules/config/src/store.ts	50	10/10 Green
modules/tasks/src/healthContract.ts	50	10/10 Green
modules/tools/src/aliases.ts	50	9.7/10 Green
modules/tools/src/healthBatches.ts	50	9.5/10 Green
modules/tools/src/textScan.ts	50	9.7/10 Green
modules/toolcall-format/src/repairNative.ts	48	10/10 Green
modules/toolcall-format/src/types.ts	48	9.7/10 Green
packages/webview/src/segments.ts	48	10/10 Green
modules/session/src/citeRepair.ts	47	9.5/10 Green
modules/tasks/src/citeResolve.ts	47	10/10 Green
packages/webview/src/ctxEdit.ts	47	10/10 Green
packages/webview/src/security.ts	47	10/10 Green
modules/engines/src/reasoningPolicy.ts	46	10/10 Green
modules/tasks/src/changesTypes.ts	46	10/10 Green
scripts/sync-version.mjs	46	9.7/10 Green
modules/business-policy/src/types.ts	45	10/10 Green
modules/session/src/policyScreen.ts	45	9.7/10 Green
packages/core/src/handlers/modelsReprobe.ts	45	9.7/10 Green
scripts/check-docs.mjs	45	10/10 Green
modules/kernel/src/wire.ts	44	10/10 Green
modules/session/src/lead.ts	44	10/10 Green
modules/session/src/persist.ts	44	10/10 Green
modules/session/src/policyGate.ts	43	9.7/10 Green
modules/context/src/images.ts	42	10/10 Green
modules/session/src/compactTrim.ts	42	10/10 Green
scripts/gen-update-feed.mjs	42	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/ThemeCss.kt	41	9/10 Yellow
modules/engines/src/claudeContext.ts	41	10/10 Green
modules/channels/src/semaphore.ts	40	10/10 Green
packages/webview/src/securitySection.tsx	40	10/10 Green
modules/engines/src/outputCap.ts	39	10/10 Green
modules/engines/src/nativeMessages.ts	38	10/10 Green
packages/webview/src/channelSecurity.tsx	38	10/10 Green
modules/channels/src/transient.ts	37	10/10 Green
modules/session/src/stepSave.ts	37	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/AddSelectionToChatAction.kt	36	9.2/10 Yellow
modules/tools/src/toolBase.ts	36	9.7/10 Green
scripts/rewrite-imports.mjs	36	9.7/10 Green
modules/config/src/roleMigrate.ts	35	10/10 Green
modules/session/src/sessionTypes.ts	35	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartToolWindowFactory.kt	34	9.5/10 Green
modules/context/src/sniff.ts	34	10/10 Green
modules/kernel/src/result.ts	34	10/10 Green
modules/roles-skills/src/roles.ts	34	10/10 Green
modules/engines/src/fakeCall.ts	33	10/10 Green
modules/roles-skills/src/activeLead.ts	33	10/10 Green
modules/session/src/runEvents.ts	33	9.7/10 Green
modules/session/src/divert.ts	33	10/10 Green
modules/slash/src/types.ts	33	10/10 Green
modules/tools/src/builtins.ts	32	10/10 Green
packages/evals/src/configStore.ts	32	9.7/10 Green
modules/engines/src/nativeBudget.ts	31	10/10 Green
modules/setup/src/settingsEscalation.ts	30	9/10 Green
modules/context/src/projectContext.ts	29	10/10 Green
modules/slash/src/run.ts	29	10/10 Green
scripts/new-module.mjs	29	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarStartup.kt	28	9.7/10 Green
packages/webview/src/channelColors.tsx	28	10/10 Green
packages/webview/src/App.tsx	27	9/10 Green
modules/session/src/childTypes.ts	26	10/10 Green
modules/session/src/delegateArgs.ts	26	10/10 Green
modules/setup/src/api.ts	26	9.7/10 Green
modules/setup/src/recommendRefusals.ts	26	10/10 Green
modules/business-policy/src/secretTypes.ts	25	10/10 Green
modules/roles-skills/src/effective.ts	25	10/10 Green
packages/webview/src/SlashMenu.tsx	25	10/10 Green
modules/atlassian/src/assignee.ts	24	10/10 Green
modules/engines/src/modelRetry.ts	23	10/10 Green
packages/webview/src/SetupWizard.tsx	23	10/10 Green
packages/webview/src/slashMenuModel.ts	23	10/10 Green
hosts/vscode/src/diffContent.ts	22	10/10 Green
modules/kernel/src/api.ts	22	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/SecretStore.kt	21	9.7/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/Env.kt	21	10/10 Green
modules/setup/src/sessionFiles.ts	21	10/10 Green
modules/session/src/changedMerge.ts	20	10/10 Green
modules/roles-skills/src/defaults/goldenPipeline.ts	19	10/10 Green
modules/slash/src/parse.ts	19	10/10 Green
packages/webview/src/Busy.tsx	19	10/10 Green
packages/webview/src/removalImpact.ts	19	9.2/10 Yellow
packages/core/src/index.ts	18	10/10 Green
packages/sidecar/src/main.ts	18	10/10 Green
modules/config/src/files.ts	17	10/10 Green
modules/roles-skills/src/api.ts	17	10/10 Green
modules/session/src/handover.ts	17	10/10 Green
modules/slash/src/commands/help.ts	17	10/10 Green
modules/slash/src/registry.ts	17	10/10 Green
scripts/lib/walk.mjs	17	10/10 Green
modules/permissions/src/preview.ts	16	10/10 Green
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
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/OpenChatAction.kt	12	9.2/10 Yellow
modules/business-policy/src/rules/passwords.ts	12	10/10 Green
packages/evals/fixture/base/src/duration.js	12	10/10 Green
packages/evals/fixture/last-commit/src/strings.js	11	10/10 Green
modules/engines/src/api.ts	10	10/10 Green
modules/slash/src/commands/index.ts	10	10/10 Green
packages/webview/src/index.tsx	10	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartUpdateSettingsProvider.kt	9	9.7/10 Green
modules/code-health/src/api.ts	9	10/10 Green
modules/engines/src/engineFor.ts	9	10/10 Green
packages/evals/fixture/base/src/cart.js	9	9.7/10 Green
modules/catalog/src/normalize.ts	8	10/10 Green
modules/config/src/api.ts	8	10/10 Green
modules/permissions/src/api.ts	8	10/10 Green
modules/slash/src/api.ts	8	10/10 Green
packages/core/src/handlers/slash.ts	8	10/10 Green
modules/tasks/src/api.ts	8	10/10 Green
modules/business-policy/src/api.ts	7	10/10 Green
modules/roles-skills/src/defaults/shippedSkill.ts	7	10/10 Green
packages/evals/fixture/base/src/strings.js	7	10/10 Green
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProjectPaths.kt	6	10/10 Green
hosts/vscode/vitest.config.ts	6	10/10 Green
modules/context/src/api.ts	6	10/10 Green
modules/models/src/api.ts	6	10/10 Green
modules/session/src/api.ts	6	10/10 Green
packages/webview/vitest.config.ts	6	10/10 Green
packages/evals/fixture/base/src/config.js	5	10/10 Green
packages/evals/fixture/base/src/index.js	5	10/10 Green
packages/evals/fixture/base/src/range.js	5	9.7/10 Green
packages/webview/src/SetupWizardSteps.tsx	5	10/10 Green
modules/catalog/src/api.ts	4	10/10 Green
modules/kernel/src/errorMessage.ts	4	10/10 Green
hosts/vscode/src/errorMessage.ts	3	10/10 Green
modules/diagnostics/src/api.ts	3	10/10 Green
modules/interaction/src/api.ts	3	10/10 Green
modules/ledger/src/api.ts	3	10/10 Green
modules/toolcall-format/src/api.ts	3	10/10 Green
modules/atlassian/vitest.config.ts	2	10/10 Green
modules/business-policy/vitest.config.ts	2	10/10 Green
modules/catalog/vitest.config.ts	2	10/10 Green
modules/channels/vitest.config.ts	2	10/10 Green
modules/code-health/vitest.config.ts	2	10/10 Green
modules/context/vitest.config.ts	2	10/10 Green
modules/diagnostics/vitest.config.ts	2	10/10 Green
modules/config/vitest.config.ts	2	10/10 Green
modules/kernel/src/version.ts	2	10/10 Green
modules/kernel/vitest.config.ts	2	10/10 Green
modules/engines/vitest.config.ts	2	10/10 Green
modules/interaction/vitest.config.ts	2	10/10 Green
modules/kernel/src/faults.ts	2	10/10 Green
modules/ledger/vitest.config.ts	2	10/10 Green
modules/models/vitest.config.ts	2	10/10 Green
modules/permissions/vitest.config.ts	2	10/10 Green
modules/roles-skills/vitest.config.ts	2	10/10 Green
modules/session/vitest.config.ts	2	10/10 Green
modules/setup/vitest.config.ts	2	10/10 Green
modules/tasks/vitest.config.ts	2	10/10 Green
modules/toolcall-format/vitest.config.ts	2	10/10 Green
modules/tools/vitest.config.ts	2	10/10 Green
packages/core/vitest.config.ts	2	10/10 Green
modules/slash/vitest.config.ts	2	10/10 Green
packages/sidecar/vitest.config.ts	2	10/10 Green
packages/evals/vitest.config.ts	2	10/10 Green
packages/protocol/vitest.config.ts	2	10/10 Green
Findings:
modules/permissions/src/permissions.ts:34	safeGroup swallows groupOf exceptions and returns undefined, so decide() line 79 treats a malformed external preview as non-external and auto-allows it under bypass (fail-open), contradicting the fail-closed catch in decide | high | verified | in decide, on a safeGroup throw return 'ask' (fail closed) instead of falling through to 'allow'
scripts/check-functions.mjs:100	nextBaseline drops a baselined entry whenever its current metrics are within limits, so a baselined function that shrinks (e.g. 200 -> 150 lines, limits 40) is warned as 'fixed' (line 138) and its baseline silently deleted by --update; combined with findFailures (line 89, compares only against max(baseline, limits)) the baseline ratchet is lost, contradicting the 'drops fixed entries, never adds' guarantee | high | verified | in nextBaseline keep entries whose baselined metrics still exceed the limits (over(b, limits)) in addition to over(m, limits); keep max(baseline, limits) comparison in findFailures
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewRouter.kt:174	large dispatch: routeSync is a ~30-branch when that maps type strings to handlers; new webview message types require editing this block | med | verified | collapse into a Map<String, (RpcLink, JsonObject) -> Unit> (or sealed Action type) with a default fall-through to link.request; keeps ordering semantics identical
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/StewartPanel.kt:105	string interpolation of JsonObject into JavaScript: `window.__stewartInbound(${msg})` — if any string field ever contains `)` or `;`, the emitted script breaks or changes meaning (injection into page script) | med | unverified (no runtime/JCEF e2e test exercised; depends on whether webview.js sanitizes before post and on kotlinx JsonObject.toString() (valid JSON, but string fields are not script-safe)) | serialize via a safe channel: pass the message as a JSON string literal through a properly escaped wrapper (e.g. JSON.stringify of the stringified object) or JBCefJSQuery/response callback instead of raw interpolation
hosts/jetbrains/src/main/kotlin/com/adb/stewart/StewartProjectService.kt:76	ensureStarted mixes 4 concurrency concerns (stale-supervisor dispose, start latch, background Task, EDT install) — 11 branches, 47 lines, hard to reason about cancel/restart races | med | verified | split into resolveNode() / spawnSupervisor() / disposeStale() with a small state machine (Idle/Starting/Running) to replace the startInProgress boolean + null supervisor checks
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt:72	when-dispatcher with 18 branches over 20+ host methods in one function | med | verified | split into per-capability sub-handlers or a method->handler map; keep one entry point but one branch per group (files, secrets, procs, diag, workspace)
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt:42	run() has 12 branches (over 10 threshold) mixing process setup, command resolution, logging and two spawned reader/waiter threads in 49 lines | med | verified | extract startProcess() and outputPump() so run() only wires handle registration and returns
hosts/vscode/webview/webview.js:1	checked-in minified bundle (Preact + yaml parser + app inlined, ~880 KB, no source maps); CodeMetrics misparses it (139 lines but 1791 lexical branches on line 1) | med | verified | treat as build output: regenerate via the bundler (esbuild bundle per AGENTS.md commands) and never edit by hand; optionally add a source map or exclude from source-size gates
modules/atlassian/src/tools.ts:1	file over 500 lines (663 LOC, 49 functions): 11 tool definitions in one module | med | verified | split the gated write tools (jira_comment/transition/create/edit + confluence_write_page) into a sibling file, e.g. proposed: modules/atlassian/src/write-tools.ts, keeping atlassianTools() in tools.ts as the registry
modules/business-policy/src/check.ts:63	duplication / hidden coupling: applyOutbound re-derives the password tool-withhold (covered-set + mergeUnique) that project.ts's projectPasswords already computes | med | verified | Have applyOutbound compose by calling projectPasswords(base) on the privacy-projected base and reconciling only the rule ids, rather than re-scanning for 'passwords' and filtering by `covered`
modules/diagnostics/src/debug.ts:38	Security: redact() only masks authorization/Bearer-style tokens; X-Api-Key and api_key header formats pass through unreplaced | med | verified | Add x-api-key/api_key variants to the regex or document the intentionally limited scope
modules/kernel/src/events.ts:55	No end-of-stream flush: coalesced delta text older than the 30ms frame is silently dropped unless a non-delta event or an explicit flush() arrives; production wiring never flushes | med | verified | Add a documented close()/end-of-run flush to EventBus (e.g. on run.finished emit or an explicit close step in the run manager) so the tail of every stream is delivered
modules/session/src/taskRun.ts:19	exported symbol used only within its own file (UNBOUNDED_TURNS) | med | unverified (grep for UNBOUNDED_TURNS across the repo shows only the two in-file references; did not confirm whether the module is consumed via a public barrel that re-exports it) | Make UNBOUNDED_TURNS a module-private constant, or confirm it is part of the public API and document that intent
modules/tools/src/policy.ts:11	Security-sensitive read-only classification is a broad allow-list (24 programs incl. git/find/rg) plus a set of hand-written regexes (HARMLESS_REDIRECTS, VERSION_PROBE, CD_SEGMENT, SED_PRINT) parsing shell syntax; e.g. the `2>&1` alternative in HARMLESS_REDIRECTS does not cover `&>` or `2> file`, so some write redirects may be missed by the strip while the later /[><]/ check is the only backstop | med | unverified (No command-level test run (typecheck gate was denied to the auditor role); regex edge cases (e.g. `&> file`, `2> x`) were inspected by reading only, not executed) | Replace the hand-rolled shell-token regexes with a real shell parser (or the splitShellPrograms path only), and drop programs whose flags are not fully enumerable (find -delete already special-cased shows the list will grow)
modules/tools/src/process.ts:68	`void proc.killTree()` fire-and-forget in both GetDiff and RunTerminal abort handlers; the kill promise is unawaited, so a failing or slow killTree is silently dropped and the process tree may outlive cancellation | med | verified | Await killTree in the abort handler with a catch that logs via this.host.diag, or track the kill promise and settle it before the tool result is returned
modules/tools/src/policy.ts:54	Magic index `parts[i - 1]` in dropSafeSegments reaches into the previous split element to detect a preceding `|`; correct only because the split regex keeps separators as odd-indexed elements, so the pattern and this index are a hidden coupling | med | verified | Split with a callback that yields {seg, sep} pairs (or iterate pairs explicitly) instead of positional indexing into the parts array
modules/tools/src/types.ts:132	validateNested rewrites a label string with a regex ("argument 'x' for y" → "y") to reuse validateArgs for nested objects; fragile to label-format changes and mixes formatting with validation | med | verified | Pass the owning object name (not a rendered label) into validateArgs and render the label from name+key at the end
packages/sidecar/src/rpc.ts:18	ineffective guard: isResponse casts m to RpcRequest and tests (m as RpcRequest).method === undefined, which is always true; isResponse therefore reduces to typeof id === "number", identical to isRequest, so the type predicate provides no discrimination (a response and a request are distinguished only by dispatch order at line 106) | med | verified | change the test to (m as RpcResponse).result !== undefined || (m as RpcResponse).error !== undefined, or check 'method' === undefined via (m as Partial<RpcRequest>).method
packages/sidecar/src/rpc.ts:80	size check on the unsplit buffer: Buffer.byteLength(this.buffer) after the while-loop compares the whole remaining buffer (all queued lines) against maxLineBytes, while the per-line check at line 75 checks only the extracted line — a legal line buffered behind earlier partial data can be discarded by the buffer-level check | med | unverified (read-only type-level reasoning; missing check: unit test feeding >maxLineBytes total in multiple chunks whose individual lines are all under the limit) | track bytes of the partial last line only (buffer.slice(lastNewline+1)) when enforcing maxLineBytes
packages/webview/src/stateHandlers.ts:175	complex function: onPlanSettled has 20 lexical branches (CodeMetrics) encoding card-merge/dedup invariants across live card, transcript cards and generation matching | med | verified | Extract the 'mine' predicate and the live-card/transcript-card index resolution into named helpers (e.g. isOwnPlanCard, resolveSettleIndex), each covered by a focused unit test
scripts/check-functions.mjs:68	functions named '(anonymous)' or '(callback)' that occur more than once in the same file collide on the dedup key only when the name matches; two '(callback)' fns get keys #2, #3 which is fine, but nameOf never resolves unkeyed object-literal method shorthand (ts.isPropertyAssignment is false for `f() {}`), so such methods are all keyed '(anonymous)#n' per file and the per-file seen counter resets per file only — verified by reading nameOf (lines 26-33): no PropertyDeclaration/PropertyAccess path for method shorthand, so e.g. `methods = { handle(){} , handle2(){} }` is fine by name but `obj = { a() {} }` nested object methods report '(anonymous)' | med | verified | in nameOf, when the parent is an ObjectLiteralElement with no name, walk up to the enclosing variable/property declaration to derive a name, or use the object literal's variable name as prefix
scripts/complexity-scan.mjs:11	local walk() duplicates scripts/lib/walk.mjs (whose header says it is the shared walker for scripts/check-*.mjs) with a different SKIP strategy (regex on joined path vs per-name Set) and no 'build'/'coverage' exclusions | med | verified | delete the local walk and import { walk } from scripts/lib/walk.mjs, feeding it a collector
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewResources.kt:14	CSP allows style-src 'unsafe-inline' — required for the runtime themeCss <style> injection, but it weakens the otherwise strict CSP | low | verified | keep nonce for scripts; if style injection must stay dynamic, document the trade-off; alternative is injecting theme vars via JS (document.documentElement.style.setProperty) so style-src can be 'nonce-...'
hosts/jetbrains/src/main/kotlin/com/adb/stewart/UserConfigDir.kt:47	copyMissing swallows all exceptions silently (empty catch) — a failed legacy migration is invisible; the comment says best-effort but there is no log | low | verified | log at LOG.debug/info in the catch instead of an empty block so a broken migration is diagnosable
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewRouter.kt:161	failure() uses e.cause?.message ?: e.message ?: "error" — for CancellationException/InterruptedException from .get(), cause?.message can be null and the user sees a bare "error" | low | unverified (depends on which exception types SidecarSupervisor/Link surface through CompletableFuture; not traced through the sidecar) | map known exception types (CancellationException, TimeoutException, ExecutionException) to a specific message before falling back to the generic string
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/WebviewResources.kt:36	inlineHtml escapes </script and </style ad-hoc; the CSP meta content attribute interpolates csp(nonce) directly — a nonce containing `"` would break the HTML attribute (newNonce() is Base64, so safe today, but no guard) | low | unverified (newNonce() at line 17-21 uses Base64.getEncoder() which cannot produce `"`; flagged as latent, not an active defect) | assert/validate that nonce matches ^[A-Za-z0-9+/=]+$ before interpolation, or HTML-escape the attribute value
hosts/jetbrains/src/main/kotlin/com/adb/stewart/webview/StewartPanel.kt:37	closed is @Volatile private set but set from dispose() on any thread while pushInbound/runScript read it on the EDT — the guard is best-effort (a JS call can land between the check and the executeJavaScript call) | low | verified | document that dispose() must be called on the EDT, or move the closed check inside the invokeLater block (already done for the JS call) and rely on JCEF's own disposal guard
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt:278	dead code — top-level nodeStewartError() has no non-test caller in src | low | verified | wire it into the 'no Node 22' UI path or remove; it is only referenced by a plan doc
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt:176	memory — whole archive (up to 150 MB) buffered into a ByteArrayOutputStream before hash/extract | low | verified | stream to a temp file and hash in one pass (sha256Hex(InputStream) already exists) to avoid a full in-RAM copy
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt:180	security — instanceFollowRedirects=true without re-validating the redirect target scheme/host | low | unverified (no live redirect from nodejs.org was observed; only static read of the HttpURLConnection setup — run a download against a redirecting stub to confirm behavior) | after a redirect, assert conn.url still points at https://nodejs.org (or a pinned allow-list) before reading the body
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/NodeFetcher.kt:77	complexity — resolveNode has 7 parameters (6 defaults) including a lambda fetch with a self-referential default | low | verified | introduce a NodeResolveConfig parameter object (or a builder) to collapse the parameter list and make the fetch default explicit
hosts/jetbrains/src/main/kotlin/com/adb/stewart/rpc/Link.kt:100	subtle control flow — non-local return inside synchronized(pending) in close() skips pending.values()/clear() | low | verified | compute the early-return outside the synchronized block (e.g. val wasClosed = closed) to avoid relying on the JVM's in-synchronized return semantics
hosts/jetbrains/src/main/kotlin/com/adb/stewart/rpc/Link.kt:139	hot path — readLine reads char-by-char with per-byte maxLineBytes check | low | verified | read into a reusable buffer / use a line-reading loop that batches, and only apply the byte cap per chunk, to reduce syscall/decoder overhead on large lines
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarSupervisor.kt:208	swallowed error — catch (_: Throwable) around OSProcessUtil.killProcessTree before destroyForcibly() | low | verified | log the Throwable (LOG.debug) rather than discarding it, to aid diagnosing why the tree kill failed
hosts/jetbrains/src/main/kotlin/com/adb/stewart/sidecar/SidecarSupervisor.kt:53	threading — restartAttempt/spawnedAt/process mutated outside the lock in a couple of paths (launch sets them under lock, but restartAttempt is also read in nextDelay) | low | unverified (no concurrent-execution reproduction was performed; static read only — run the existing supervisor restart tests under a stress harness to confirm) | guard restartAttempt and spawnedAt with @Volatile or confine all mutations to the lock to make the crash-loop accounting race-free
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt:58	handles map entries are removed only when the process exits (waiter thread, line 81); killTree/cancel do not remove, so lingering processes accumulate entries | low | unverified (no runtime/long-session observation; removal-on-exit verified by reading the waiter thread at ProcessRegistry.kt:81) | evict on killTree or bound the map; confirm sidecar always sends proc.exit for long-lived processes
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt:152	diffShow and diffPreview are fire-and-forget invokeLater with swallowed errors (only LOG.warn) while the RPC already returned {} success | low | verified | return a result future from the diff path, or document best-effort semantics and surface the warn to the sidecar
hosts/jetbrains/src/main/kotlin/com/adb/stewart/actions/AddSelectionToChatAction.kt:26	tool-window id 'Stewart' hardcoded here and in OpenChatAction.kt:10, drifting independently from StewartProjectService.kt:50 GROUP constant; selection->'@selection' text block also duplicates host.editor.selection logic in HostRequestHandler.kt:128 | low | unverified (strings verified identical by search; impact is a future drift risk, not an observed defect) | single shared TOOL_WINDOW_ID constant and a common helper for selection metadata; drift currently hypothetical
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/ProcessRegistry.kt:118	running() has no production callers (tests only) and its while(true) NoSuchElementException retry loop is defensive hardening exercised only by a dedicated test | low | verified | remove if not part of a public API, or keep with a comment noting it is test-only
hosts/jetbrains/src/main/kotlin/com/adb/stewart/host/HostRequestHandler.kt:43	str/strOrNull/nullableStr are three near-identical param extraction helpers; strOrNull is a no-op relative to nullableStr for string values | low | verified | collapse to one accessor plus a required-or-throw wrapper
hosts/vscode/src/routes.ts:115	fallback forwards every unknown webview message type straight to core.dispatch, exposing the full protocol surface to the webview | low | unverified (requires enumerating the core dispatch surface to confirm forwarded methods are all gated/permission-checked) | replace the catch-all with an explicit allowlist of forwarded methods (or a logged reject for unknown types)
hosts/vscode/src/extension.ts:76	CSP nonce is String(Date.now()) — weak, predictable nonce | low | unverified (exploitability depends on the webview's actual load surface (only local webview.js/css loaded); not exercised in tests) | use a 16+ byte crypto random string (node:crypto randomBytes('hex'))
hosts/vscode/src/host.ts:121	writeAtomic duplicates writeBinary (hosts/vscode/src/host.ts:109) line-for-line except content encoding | low | verified | extract one temp-file write helper taking a Buffer, shared by both
modules/atlassian/src/adf.ts:15	textWithMarks wraps the whole string per mark, so a code mark inside strong/em/link yields unescaped inner backticks | low | unverified (no unit test exercising nested code+emphasis/link marks was run; needs a render test with marks [strong, code] or [code, link]) | render marks in two passes (wrap outer mark after inner content is fully escaped) or track code state so inner code marks use non-backtick delimiters
modules/atlassian/src/createmeta.ts:41	pagedList caps at MAX_PAGES=10 and breaks silently if the server has more entries, so listCreatableTypes/unfillableFields can be truncated with no signal | low | unverified (needs a fixture/server with more than 10*maxResults createmeta entries to confirm reachability; live projects observed have far fewer) | log/warn when entries are exhausted past the page cap, or surface a truncated flag on the result
modules/atlassian/src/tools.ts:123	duplication: the {site: optional site host} parameter property is repeated verbatim in 10 tool specs (lines 123, 176, 226, 265, 308, 356, 439, 536, 567, 605, 641) | low | verified | extract a shared SITE_PARAM constant and spread it into each spec's properties object
modules/atlassian/src/tools.ts:136	duplication: identical try/catch → throw new Error(formatAtlassianError(e)) wrapper in 13 tool handlers (lines 136, 200, 241, 285, 326, 378, 462, 551, 588, 624, 658) | low | verified | extract a guard-async helper, e.g. withAtlassianError(fn) that wraps execute bodies
modules/atlassian/src/tools.ts:402	duplication: resolvePageTarget repeats the id-vs-URL + site-override resolution already inlined in confluencePageTool (lines 190-196) | low | verified | route confluencePageTool's execute through resolvePageTarget as well
modules/atlassian/src/jira.ts:188	unverified API contract: updateIssueSummary PUT shape is inferred, not live-verified | low | unverified (requires a live Jira Cloud call (or e2e) to confirm PUT /rest/api/3/issue/{key}?fields=summary accepts {fields:{summary}}; the code comment itself flags this as pending) | no code change required; verify the endpoint live or in a JCEF e2e and drop the 'live verification pending' note in the doc comment
modules/business-policy/src/sanitize.ts:74	inconsistent inspection: object keys and string values are scanned as 'unknown' (line 76, 53) while the sibling key:value pair uses 'json' (line 54); a 'json' format would inspect the same text differently | low | unverified (No test comparing inspectCall/secretLabels output on object keys with vs without a JSON format was run; only the code shape was read) | Pass the call's TextFormat (or at least 'json' for object keys) to note() so key/value and pair inspections agree
modules/business-policy/src/project.ts:67	cast `as Msg` in projectPlain hides a role mismatch: redactedContent can replace tool content with a user/assistant withhold marker while the message keeps role 'tool' | low | unverified (Not verified end-to-end: whether an uninspectable tool message actually reaches projectPlain (check.ts privacyProjected replaces tool content first, but the passwords-only path is untested)) | Handle tool-role uninspectable content in projectTool instead of the shared redactedContent, or drop the cast and type the returned union
modules/catalog/src/catalog.ts:32	Dead fallback: `model.toLowerCase().split('/').pop() ?? model.toLowerCase()` — split always returns a non-empty array so `pop()` never yields undefined; the right operand is unreachable. Also `model.toLowerCase()` is computed twice on that line. | low | verified | `const name = model.toLowerCase().split('/').pop()!;` or simply `model.toLowerCase().split('/').pop() as string`
modules/business-policy/src/secretScan.ts:80	Redundant `?? 0` / `?? ''` defensive fallbacks on `matchAll` results (`m.index ?? 0` line 80, `m[1] ?? ''` line 169, `m[2] ?? '='` line 173, `d.text[i]` line 102) — `RegExpExecArray.index` and capture groups are always present for matched groups; the fallbacks are noise. | low | verified | Drop the `?? 0`/`?? ''`/`?? '='` fallbacks; use `m.index` and `m[1]` directly
modules/business-policy/src/secretRender.ts:50	Redundant `as Line` type assertions on `lines[i]` (lines 50-51) — `lines` is already typed `Line[]`; the assertions add no safety. | low | verified | Remove the `as Line` casts; `lines[i]` is already `Line`
modules/channels/src/claude/claudeProbe.ts:16	dead export: hasEffortFlag has no consumer outside claudeProbe.ts (called only at claudeProbe.ts:65) and no test references it | low | verified | Make it module-private, or keep exported only if the public surface (api.ts) is intended to expose it — it is not re-exported there
modules/channels/src/claude/adapter.ts:80	swallowed error: `await reading.catch(() => {})` discards stdout-iteration errors after the auth probe | low | verified | Record the error via deps.debug (a DebugSink is available on ClaudeDeps) before re-throwing/ignoring
modules/channels/src/claude/nodeSpawn.ts:155	swallowed error: rmDir catches and drops rm() failures — a failed temp-dir cleanup is silent (leaves temp files behind) | low | verified | Log the failure at debug level instead of an empty catch
modules/channels/src/claude/nodeSpawn.ts:99	swallowed error: `await proc.kill().catch(() => {})` in reapAfterKill hides kill failures | low | verified | Acceptable as a best-effort bound, but a debug log on failure would aid diagnosing leaked child processes
modules/channels/src/claude/nodeSpawn.ts:71	silent fallback in signalGroup: when SIGTERM to the process group throws (no group / ESRCH), proc.kill(sig) is used with no diagnostic | low | verified | Add a debug log or return a bool so callers can observe the degraded path
modules/channels/src/claude/claudeProbe.ts:43	lexical branch count 12 on probeHelpEffort/probe (chain of ternaries + ??), the only lexical >10 branch site in scope | low | verified | Split the two ternary-return lines into explicit if/return blocks to bring measured complexity below the >10 threshold
modules/channels/src/openaiReasoning.ts:31	reasoningTokensOf is exported but only consumed inside openaiReasoning.ts (lines 50, 54) and tests; not part of the api.ts surface | low | verified | Narrow to module-private export or re-export via api.ts if it is meant to be public
modules/channels/src/stream.ts:14	resource: per-chunk stall timer kept running after the stream read wins the race; the pending reader.read() is never cancelled, and a later-resuming stream can extend the generation past stallTimeoutMs (timer not re-armed between chunks) | low | unverified (no test or runtime run exercises a stream that stalls once then resumes; CodeMetrics confirms only one clearTimeout site (line 14) in nextChunk, so timer accumulation across chunks is structurally present but the reachable impact is unproven) | in lines(), cancel reader.read() on stall (reader.cancel()) and break the loop; or route the stall timeout through the AbortSignal so the stream is torn down
modules/channels/src/service.ts:36	contract: `c.security?.[id] ?? global[id]` means a per-channel false can never override a globally-true rule, which contradicts the 'Per-rule override of the global switch' comment in service.ts:25-26 | low | unverified (no test covers a per-channel `security: {rule: false}` entry against the default ALL_ON global; behavior is inferred from reading rulesFor and the ChannelSpec comment only) | if explicit per-channel disable must win, branch on `id in (c.security ?? {})`; otherwise fix the comment to say channel overrides can only enable rules that are globally off
modules/code-health/src/scanFunctions.ts:37	Overly permissive fn classification: any brace block whose header contains a parenthesized group is treated as a function, so non-function constructs (e.g. `new Foo(x) {`, multi-line object/conditional expressions) can be miscounted as functions | low | unverified (No test or corpus exercise misclassifies a non-function brace block as a function; existing fixtures (modules/code-health/test/metrics.test.ts) only cover declared functions. Run scanBrace on a corpus containing object literals spanning braces and assert no phantom functions appear.) | Require an assignment/declaration anchor (`fnName`-style pattern) before classifying `braceKind` as fn, or document the misclassification rate with a fixture proving impact
modules/code-health/src/scan.ts:29	Silent catch in scanMetrics returns measured:false and drops all functions on any scan throw, with no diagnostics | low | unverified (Behavior of scanBrace/scanIndent on pathological input (unterminated templates, deeply unbalanced braces) was not executed; only the documented 'never throws' contract from modules/code-health/test/metrics.test.ts was read. Add a test feeding adversarial input and assert whether the catch path fires.) | Log or return the error cause alongside measured:false so a genuine scanner bug is distinguishable from an unknown extension
modules/code-health/src/metrics.ts:5	CodeMetrics flags lines 5-8 as suppressions, but these are the module's own SUPPRESSION_RES detector patterns (false positive of the scanner on its own source) | low | verified | No code change; optionally exclude the regex table region when scanning self, or accept the scanner's self-match as expected
modules/engines/src/claudeCode.ts:191	Type-safety: cast of the setTimeout result to reach unref() | low | verified | Type the timer as NodeJS.Timeout and call unref() directly
modules/config/src/schema.ts:118	long cohesive schema: settingsSchema (lines 118-155, ~38 lines) is the largest single declaration in a 176-LOC file; declarative, no branches (CodeMetrics max branches 0, max fn lines 3) | low | verified | optional: split settingsSchema into named sub-objects (costLimit/escalation/setup/log) to keep the file under the 300-line softAllow ratchet as it grows
modules/config/src/userDir.ts:25	swallowed error by design: copyMissing uses empty `catch {}` twice (absent dst → copy; absent legacy source → skip) instead of an explicit not-found check | low | verified | keep as-is, or replace with an explicit `fs.stat`/ENOENT check to make the absent-file intent self-documenting; both paths are exercised by ensureUserConfigDir tests
modules/engines/src/mcp.ts:114	Unbounded request body buffering: every POST to /mcp is fully read into a chunks array with no size cap, so a misbehaving or hostile caller can exhaust server memory | low | verified | Track cumulative chunk bytes and respond 413 (or abort the stream) once a cap is exceeded before JSON.parse
modules/engines/src/mcp.ts:52	inspectCall(args) runs even when ctx.passwords is false, inspecting tool arguments for a policy that will not be applied in the non-passwords mode | low | unverified (Requires reading @stewart/business-policy inspectCall to confirm it is pure/no-op-irrelevant in non-passwords mode; only the call site in modules/engines/src/mcp.ts was read) | Guard the inspectCall call behind `ctx.passwords &&` so it only runs when business policy is active
modules/engines/src/claudePost.ts:61	5-second setTimeout in Promise.race is not unref'd (cancelWatch in modules/engines/src/claudeCode.ts:190 unrefs its equivalent), so a pending timer can hold the event loop briefly after the engine run | low | unverified (run the package tests under vitest (denied to the read-only auditor) and/or a node --trace-exit probe to confirm the timer delays process exit) | store the timer and clearTimeout on the won branch, or unref it so it never keeps the process alive
modules/engines/src/claudeComplete.ts:29	structured() JSON fallback parses three candidates (raw body, fenced block, brace-slice) with empty catch on each; brace-slice can misparse prose containing braces | low | unverified (add a unit test with a prose reply containing braces to confirm whether the brace-slice candidate can yield a wrong object) | prefer a single well-defined extraction (e.g. first balanced object scan) or keep the cascade but log which candidate won
modules/engines/src/claudeLines.ts:104	unseenRange encodes three cliSeen/cliSessionId states in one expression, making the 'pre-cliSeen session is treated as fully seen' rule easy to regress | low | unverified (run existing engine tests (denied to the read-only auditor) to confirm all three state branches are exercised) | split into a named seenIndex(turn) helper with a short comment per state
modules/kernel/src/procStart.ts:86	uncovered branch: ProcessHandle.cancel() of the withStartRetry wrapper is never exercised by tests (checked-in v8 coverage shows fn hit count 0 for cancel at line 86, while killTree at line 90 has 1); cancel() also only terminates the current attempt and leaves the retry delay timer pending, so post-cancel retries cannot occur but the timer still fires once | low | verified | add a test that calls h.cancel() on a withStartRetry handle and asserts the original process was cancelled and no respawn happens; optionally clear the pending delay timer in cancel()
modules/kernel/src/wire.ts:13	double blank line (line 13-14) between the TextProjector type and the ToolCall doc comment | low | verified | remove the extra blank line
modules/kernel/src/shellEnv.ts:35	login shell is spawned with '-ilc' (interactive); if the user's .bashrc/.zshrc emits banner text, stdout parsing still works via lastIndexOf(MARKER), but the interactive flag can trigger side effects in user rc files — deliberate trade-off, noted only | low | unverified (not executed: real login-shell behavior with noisy rc files was not run; static reading of shellEnv.ts lines 30-48 only) | no change required; keep as documented behavior (resolveShellEnv doc comment already states '$SHELL -ilc … env -0')
modules/engines/src/nativeToolExec.ts:47	Promise.race timeout abandons a still-running tool.execute (no abort propagation on the timeout path); timer is cleared in finally, but the underlying work keeps running | low | unverified (did not run the tests (typecheck/test not available in read-only role); no test or consumer inspected that proves a tool halts on its own after the 120s race rejects) | pass turn.signal/AbortController through so a timed-out execution is actually cancelled, or document that engines must self-abort on signal
modules/engines/src/nativeToolExec.ts:162	queue.shift()! is O(n) per event and queue grows unbounded per pump until consumed | low | unverified (impact depends on batch size and event count; no benchmark or failure observed) | use a head index or a real queue to avoid O(n^2) shift churn on large parallel batches
modules/engines/src/nativeToolExec.ts:23	WRITE_TOOLS hardcodes tool names ('WriteFile','EditFile','ApplyPatch'), which will silently stop emitting 'write' records if a new write tool is added | low | unverified (no cross-check against the full tool registry in modules/tools was performed to confirm these are the only write tools) | derive the set from a tool metadata flag (e.g. tool.kind === 'write') instead of a name list
modules/kernel/src/events.ts:61	Coalescing key 'runId:taskId:kind' is split back with ':'; breaks if a run id ever contains ':' | low | unverified (Trace the concrete IdGen implementation used by the production host (VS Code / JetBrains) to confirm ids contain no ':'; no direct execution was possible in this read-only session) | Use a delimiter that cannot appear in ids, or keep the fields in the pending map instead of encoding the key as a string
modules/kernel/src/glob.ts:61	Same ':' delimiter caveat applies to run/task ids when this pattern is embedded in generated globs | low | unverified (Confirm with the production IdGen implementation that run/task ids cannot contain ':') | Same as the events.ts key fix (single root cause)
modules/kernel/src/events.ts:15	Uses raw setTimeout directly while the codebase otherwise injects Clock (see Interaction) for deterministic timing | low | verified | Inject a Clock (or a setTimeout seam) into EventBus so frame timing is testable without real timers
modules/ledger/src/ledger.ts:44	Swallowed parse error: torn JSONL lines are dropped with only an optional diagnostic; if onWarn is absent (tests, some production paths), a corrupted line is silently lost with no log | low | unverified (Need to inspect RunLedger construction sites in modules/session/src (session.ts, sessionTurn.ts) and any orchestrator runtime to confirm whether onWarn is always wired in production) | Give load() a non-optional warning sink or return the skipped-line count so callers can surface corruption
modules/models/src/caps.ts:66	capsFor spreads DEFAULT_CAPS then copies user fields with a single cast to Record<string, unknown>; a mistyped key in the user's Partial<ModelCaps> would be silently written into the result (no type-level guard against stale keys) | low | unverified (Need to trace all producers of modelCaps (channels src/service.ts, claudeProbe.ts, probe writes) to check whether stale or mistyped keys actually reach capsFor) | Replace the cast loop with a typed field-by-field merge (or a small helper) so unknown/stale keys are dropped or flagged at compile time
modules/models/src/profile.ts:50	Silent fallback outPerMTok ?? inPerMTok assumes output tokens cost the same as input for live/catalog prices; if the model's real out price differs, costBlended and CostLimit accruals skew without any signal | low | unverified (Need to check @stewart/catalog's lookupModelInfo/price list shape and test coverage in modules/models/test to confirm whether single-price entries exist in practice) | Emit a warning (or record source detail) when the out price is imputed from the in price, or require both fields in PriceMap entries
modules/roles-skills/src/defaults/roles.ts:1	stale doc contract: README.md:5 claims this module owns isWriteCapableRole and roleTurnBudget, neither of which exists in src/ | low | verified | update modules/roles-skills/README.md line 5 to the symbols roles.ts actually exports (validateRoles)
modules/permissions/src/permissions.ts:95	ask() computes cat via categoryOf(req.preview) without the tool.category argument used elsewhere, so 'other' previews without an explicit category prompt as OTHER while grants may record a different category | low | verified | pass the tool descriptor into ask (or carry cat on PermissionRequest) so prompt label and grant category match
modules/permissions/src/shell.ts:111	assignmentValueEnd returns words.length when a quoted assignment value is still unbalanced at segment end; the loop can then consume one word past the assignment and the comment claims an unbalanced-value result the code does not return | low | unverified (no shell-parser test run: run a vitest case feeding 'FOO="unbalanced rm' to confirm the overrun path is unreachable or misbehaves) | clamp wi to words.length after the assignment loop, or return null for unbalanced values
modules/permissions/src/shell.ts:115	env-prefixed segments that contain no program are silently skipped (continue), so the 'every program launched is granted' invariant ignores env-only segments; comment/doc implication is weaker than stated | low | verified | document env-only segments as intentional no-ops, or fold them into the grant check explicitly
modules/session/src/changedMerge.ts:15	swallowed error: empty catch drops the write path and error when paths.resolve throws, making an out-of-project write indistinguishable from a resolve failure in the change report | low | verified | log the dropped path (or re-throw for non-expected errors) instead of a bare catch with only a comment
modules/session/src/childLimits.ts:27	reader/writer lock grant depends on pump() after holder release; a stuck reader fn would starve queued writers | low | unverified (runtime test holding the read lock while a writer waits, not run) | keep as-is if task lifetime is trusted; optionally add a stuck-lock guard/assert
modules/roles-skills/src/skills.ts:56	module-level mutable cache shippedRoles memoizes parsed YAML for the process lifetime | low | unverified (confirm DEFAULT_ROLES_YAML in modules/roles-skills/src/defaults/roles.ts is a constant) | document as safe (compile-time constant) or key/clear the cache if DEFAULT_ROLES_YAML can change
modules/session/src/child.ts:184	admitChannel swallows admission errors and returns a no-op release, silently skipping parallelism accounting for unknown channels | low | unverified (runtime trace of channelFor throwing for an unknown channel id, not run) | log the caught error so channel misconfiguration is visible
modules/session/src/plan.ts:150	Non-null assertions `this.st!` in markDone/markFailed; a caller that skips load() (direct API use, tests) gets TypeError instead of a clear error. Production callers (planDrive.ts drivePlan:76,80,87) read state first, so reachable impact is limited. | low | unverified (requires vitest run of the plan suite / typecheck to confirm no call site invokes markDone/markFailed before load()) | Replace with `const st = await this.load(); if (!st) throw new Error('plan not loaded')`
modules/session/src/planDrive.ts:61	Unguarded `(await w.plan.state())!`; if the plan file were absent at entry (e.g. dropSessionArtifacts running concurrently), currentMilestone throws TypeError instead of a 'plan missing' failure. | low | unverified (requires a test exercising drivePlan with an absent plan file; only the single caller at modules/session/src/session.ts:151 was traced, not concurrency interleavings) | `const st = await w.plan.state(); if (!st) return { status: 'failed', reason: 'plan missing', ... }`
modules/session/src/persist.ts:41	Swallowed errors: delete failures in dropSessionArtifacts are all `.catch(() => {})` — orphaned session files on partial delete are silent (deliberate best-effort, but unlogged). | low | verified | Log delete failures via host.log, mirroring the tracker-dispose catch at line 38-40
modules/session/src/history.ts:165	Swallowed catch in restoreImages: a missing/corrupt image file is silently dropped with no log (contrast: the sha256-fail path at line 159 logs). | low | verified | Log the dropped image path in the catch (host.log is available on the store)
modules/session/src/history.ts:241	Exported storedMediaType has zero coverage (coverage-final.json: f:18=0); its only apparent consumer is re-export via api.ts, no in-repo call site found. | low | unverified (requires searching the JetBrains host (Kotlin/other packages) and VS Code host for storedMediaType consumers; repo-wide search only covered text files and found re-exports, not a caller) | Add a unit test or remove the export if host packages do not consume it
modules/session/src/healthJobs.ts:29	Silent `catch {}` around JSON.parse in HealthTracker.keep, justified by a comment claiming a prior schema check — an unparseable block is dropped without a log. | low | unverified (requires confirming the upstream schema-check guarantee (task verify path) actually runs before keep() for every health reply) | Log a host-level warning when the block fails to parse (ChildDeps already available as this.d)
modules/session/src/plan.ts:117	checkpoints() builds byMilestone only when loaded state exists, but `latest` uses a different derivation (filter+pop) than byMilestone keys; two parallel mappings of the same data are a drift hazard. | low | unverified (requires reading all checkpoints() consumers (revert tool) to confirm no caller relies on the filter+pop ordering differing from milestone order) | Derive latest from byMilestone (last done milestone's value) to keep one source of truth
modules/session/src/sessionTurn.ts:96	very long (120+ char) expression assembling the host ToolRegistry from six spread sources; high edit-coupling for a single line | low | verified | build the tool list as a local array first (one entry per line) and pass it to ToolRegistry
modules/session/src/session.ts:107	forgetSession iterates all policyAnswers keys with a sessionId prefix match, while policyGate composes the key as sessionId.split('/').first — the two keying conventions must be kept in sync by convention only | low | unverified (requires tracing forgetSession's caller (ChatHistoryStore deletion hook path) to confirm which sessionId form reaches it at runtime; not traced here) | store channel ids per session in a Map<string, Set<string>> (or a small key helper shared by both files)
modules/session/src/session.ts:154	finish mixes plan continuation/pause, turn-baseline persistence, diff computation, outcome and cost emission in one 20-line method | low | verified | extract baseline save and diff+outcome steps into small private helpers
modules/session/src/sessionTools.ts:20	loose input coercion (String(args.id ?? ""), Array.isArray + map(String)) repeated in loadSkillTool, askUserTool, setCheckTool | low | verified | use a shared runtime args validator/parsing helper per tool
modules/session/src/planOps.ts:63	planSummary returns Promise<unknown> and callers cast it (session.ts:226, test harness) | low | verified | declare an explicit PlanSummary return type and drop the casts at call sites
modules/session/src/policyGate.ts:35	long (180+ char) for-of line emitting one policy.notice per rule | low | verified | extract a per-rule emit helper or format the event object on its own lines
modules/session/src/runEvents.ts:12	failedRunEvent/finishedEvent duplicate runId/roleId/kind boilerplate across three event shapes | low | verified | extract a base finished-event builder taking status + extras
modules/session/src/compact.ts:7	11 module-level magic constants (DEFAULT_WINDOW, THRESHOLD, KEEP_TURNS, KEEP_TAIL, TOOL_SNIPPET, READ_SNIPPET, COOLDOWN, HARD, SECOND_KEEP, SECOND_CAP, SOURCE_CAP) concentrate compaction policy; tuning requires editing this file | low | verified | group into a named CompactionPolicy object with one documented default
modules/session/src/compact.ts:198	transcript mutation (splice in place of a.slice range) is implicit in summarisePass; the caller reads a changed object but the signature Promise<boolean> does not say so | low | verified | return the new transcript or name the parameter inOut
modules/session/src/compact.ts:44	user-message filter `role==='user' && !startsWith('[image from') && !startsWith(SUMMARY_PREFIX)` duplicated in cutIndex and lastUserIndex; image-prefix literal also appears twice | low | verified | extract isRealUserMessage(m) and a named IMAGE_PREFIX constant
modules/session/src/compact.ts:252	bare catch swallows malformed archive lines (commented 'a torn line is skipped') and expandArchived silently returns the compacted transcript on any read error | low | verified | log via host.log before returning fallbacks so archive corruption is diagnosable
modules/session/src/compact.ts:273	hard-coded recursion cap depth<20 in expand without justification or error on exceeding | low | verified | named constant with a comment; optionally log when the cap is hit
modules/session/src/citeRepair.ts:32	repairability of health_invalid decided by substring matches on detail text ('missing file', 'scope not covered') — brittle if @stewart/tasks changes wording | low | unverified (grep of @stewart/tasks failureText/detail strings and running the session test suite (denied to auditor role)) | add structured evidence codes (e.g. detail.kind) and switch on those
modules/session/src/citeRepair.ts:13	hard-coded cap of 10 hint lines silently drops further citation issues | low | verified | named constant with a comment, or an '…and N more' suffix
modules/session/src/functionTask.ts:48	empty eligible chain yields task.started with empty agentId and check.result passed:false whose evidence is the 'no qualified function agent…' message rather than structured evidence | low | verified | skip task.started when chain is empty and emit a dedicated no-agent event, or add a structured evidence code
modules/session/src/turnState.ts:91	abort listener attached with { once: true } but never removed on the normal (non-abort) race outcome, in a helper called on long-lived run objects | low | unverified (static read of turnState.ts:87-93 only; did not run a runtime test counting listener accumulation over many abortRace calls) | Capture the handler in a const and remove it via signal.removeEventListener in a finally after the race settles
modules/session/src/taskEvents.ts:86	onEvent dispatches by an if-chain over EngineEvent.kind (6 branches) instead of a kind-to-handler map | low | verified | Replace the if-chain with a Record<EngineEvent["kind"], (ev, c, agent) => void> table and a default entry for the stop/error fallthrough
modules/setup/src/conformanceShared.ts:79	swallowed error: for-await over channel.chat has no try/catch; a throwing next() rejects the returned promise of channelProbe | low | unverified (no test or call site observed where channelProbe is used outside windowProbe; the reject path is inferred from the iterator contract, not executed) | wrap the drain in try/catch and surface the error, or document that channelProbe's rejection is consumed by windowProbe
modules/setup/src/probeDrain.ts:34	unbounded wait: drain's 'slow' verdict relies on the previous probe's onSettle promise eventually resolving; a never-settling promise makes each same-channel candidate wait the full drainMs | low | unverified (no adapter observed that registers onSettle without calling settle; the wait is bounded by PROBE_DRAIN_MS so impact is at most a 10 s stall per candidate, inferred from the code shape, not a repro) | add a comment that this relies on callers settling their onSettle promise, or cap the wait on the in-flight promise itself
modules/setup/src/api.ts:19	very long single re-export line (~280 chars, 10 symbols) hurts diff/line-wrapping ergonomics; file is the module's only import surface | low | verified | split the probe.ts re-exports onto multiple `export {} from "./probe.js"` lines, one group per concern (constants, runner, types)
modules/setup/src/cascade.ts:86	comma operator chains two assignments in one statement (`(next.agent = r.to), (hit = true)`) — non-idiomatic style, may trip lint rules | low | verified | split into two statements per condition: `next.agent = r.to; hit = true;`
modules/setup/src/session.ts:110	update() recomputes two JSON.stringify comparisons on every patch even when evaluation is absent (minor perf cost, hot path for progress events) | low | verified | short-circuit: skip the stale-eval computation when this.draft.evaluation is undefined or patch has neither 'candidates' nor 'evaluator' key
modules/setup/src/settingsEscalation.ts:20	parseYaml(baseSettings) result is cast to Record<string, unknown> without guarding malformed/empty YAML (throws propagate to caller) | low | unverified (need to trace whether callers (handleSetupSessionUpdate in packages/core) pre-validate settings.yaml before invoking; not run (typecheck/test denied)) | wrap parse in try/catch and fall back to {} on parse failure, or document that callers guarantee well-formed settings.yaml
modules/setup/src/sessionFiles.ts:19	restoreSetupFiles swallows per-file write errors via .catch(() => {}) during rollback — a failed restore is silent | low | verified | collect failed filenames and log via deps.log (already present on SetupSessionDeps) so a partial restore is diagnosable
modules/setup/src/setupContext.ts:108	detectGpus spawns nvidia-smi synchronously on every gatherHardware call (5s timeout race); acceptable per doc comment but unbounded in frequency | low | unverified (need to confirm call frequency from the core handler (how often gatherHardware is invoked per setup run); not run) | cache result for the duration of one setup session, or guard with a module-level in-flight promise
modules/setup/src/recommend.ts:261	142-character single-expression line composing three refusal checks with ?? chain — hurts readability | low | verified | split into a const refusal = roleRefusal(...) ?? modelRefusal(...) ?? hardRefusal(...); return refusal ? { dropped: refusal } : ...
modules/setup/src/smoke.ts:57	Potential leaked listener: abortWait adds an abort listener (once:true) that is never removed if the signal never aborts | low | unverified (No runtime observation of a never-aborting signal; coverage (modules/setup/coverage/coverage-final.json) shows the once-listener branch hit 0 times, and probe.ts:169 always aborts via the bounded deadline, so the leak path is unexercised) | Store the listener and remove it in a cleanup, or have callers clear the signal reference; currently acceptable since abort always fires in test/consumer paths
modules/slash/src/commands/init.ts:85	Fire-and-forget promise: void ctx.interaction.ask(...).then(...) detaches the analysis follow-up from run() | low | verified | Both .then branches are try/catch-guarded (lines 88-96) so no unhandled rejection; acceptable given the interactive ask may outlive run(). Could be documented or awaited if ordering matters
modules/setup/src/smokeClaude.ts:43	Error text interpolation: engine finish error string is interpolated into the red reason | low | unverified (sanitizeReason application was not traced through the full probe runner; hypothesis that raw error text never reaches the UI unredacted) | Downstream ProbeRunnerDeps.sanitizeReason (probeTypes.ts:93) redacts secrets before display; safe to leave, or normalize here too
modules/slash/src/commands/index.ts:8	Slight self-referential construction: helpCommand(() => registry.list()) captures registry before it is returned | low | verified | Functionally fine (list is read lazily); if clarity matters, build the command list after the registry is assigned
modules/tasks/src/healthContract.ts:34	readability: ~300-char single-line JSON template constant | low | verified | split HEALTH_REPORT_FORMAT into a multi-line template literal or compose it from the smaller field-constant pieces already in this file
modules/tasks/src/checkTypes.ts:38	shape: ExternalCite.abs is required even when status is 'deny' and no path was resolved | low | verified | make ExternalCite a discriminated union: { status: 'allow'; abs: string } | { status: 'deny' } so consumers cannot carry a bogus abs on denial
modules/toolcall-format/src/types.ts:41	newCallId collision-prone: counter wraps at 0xffffffff and time part is ms-resolution, so same-millisecond ids can repeat (counter distance 0 or 2^32, or across processes); no downstream dedupe found | low | unverified (unit test of newCallId across a 0xffffffff wrap and a same-ms double-call repro; multi-process repro for cross-process collisions) | Use a monotonically increasing 64-bit-safe counter (e.g. BigInt or a per-process suffix), or add a random component and assert uniqueness in a unit test
modules/toolcall-format/src/callAttr.ts:64	callAttrTagEnd is dead in practice: 0 invocations in coverage, only referenced by the module's own re-export chain (shimParser.ts:13, api.ts) which no consumer imports; docstring also promises -1 for incomplete tags but the indexOf fallback returns the next '>' | low | verified | Remove callAttrTagEnd and its re-exports if unused, or add a consumer/test; otherwise correct the docstring to describe the indexOf fallback
modules/toolcall-format/src/callAttr.ts:140	module-level /g regexes CHANNEL_MARKER_RE and ATTR_CALL_RE have mutable lastIndex after String.replace; harmless today (replace restarts at 0) but a latent trap for any future manual exec | low | verified | Create the regex inside normalizeShapes (or use non-global regexes with replaceAll) to remove shared mutable state
modules/toolcall-format/src/jsonRepair.ts:196	in decodeJsonObject the outer catch swallows the ToolCallParseException thrown at line 189, so code TC-JSON-NO-OBJECT is rethrown as TC-JSON-INVALID; the NO-OBJECT branch and its FAILURE_REASONS entry (types.ts:4) are effectively unreachable | low | unverified (unit test: decodeJsonObject('no object here') and assert the resulting ToolCallParseException.code is TC-JSON-NO-OBJECT) | Re-throw ToolCallParseException from the outer catch when e instanceof ToolCallParseException, and add a test pinning the code for a no-'{' body
modules/toolcall-format/src/shimParser.ts:287	innermostToolCall silently drops all text before the last nested opener for Gemma blocks containing nested <|tool_call> tokens; behavior undocumented | low | unverified (characterization test feeding a Gemma block with two <|tool_call> tokens and asserting which one is parsed) | Document the intended nesting rule in the docstring or add a characterization test for nested openers
modules/tools/src/aliases.ts:14	dead code: in rename(), the string-rename branch always copies out[key]=value, so file_path survives into the ReadFile args; the `to in a` guard (line 15) can never fire for this alias because the Read schema is additionalProperties:false and ToolRegistry.dropUnknownArgs (types.ts:241-247) strips it with an 'ignored unknown argument(s): file_path' note. Verified: coverage-final.json branch 4 = 0/11 executions; the Read alias tests (aliases.test.ts:29-40) assert only the surviving keys, which masks this. | low | verified | Make the string branch symmetric with the guard's intent (e.g. `if (to in a) out[key]=value; else out[to]=value`), or add a test asserting the exact resolved Read arguments with a note expectation so the duplicate-key path is pinned.
modules/tools/src/aliases.ts:26	duplicated guard: readArgs re-validates the same integer condition on a.offset twice (line 26 default and line 31 limit mapping). Behavior is consistent (limit 5, no offset -> end_line 5, per test aliases.test.ts:37-40), but the two copies could drift. | low | verified | Hoist the normalized values into a const pair (offset, limit?) once, then build the rename map from them.
packages/core/src/handlers/config.ts:127	doc comment claims 'existing rows untouched' but handleRolesAddDefaults rebuilds roles.yaml via stringifyYaml from loose {id} casts and a hand-built Set of ids; a malformed/oddly-typed user row (e.g. duplicate ids) can be rewritten or silently deduped on the unrelated Add-defaults call | low | unverified (pnpm typecheck in packages/core plus a unit test exercising handleRolesAddDefaults against a hand-edited roles.yaml with duplicate/unknown-shaped rows (not run)) | filter/append against the original parsed doc with a typed schema (as handleRolesAssignAgent does via byId Map) instead of re-stringifying {version, items} from id-cast rows
packages/core/src/handlers/integrations.ts:100	swallowed error: .env read failure maps any error (unreadable file, permissions, path) to `no ATLASSIAN_API_KEY in .env`, misreporting the cause to the user | low | verified | distinguish 'file missing' from other read errors in the catch (e.g. check the error code) and surface the real cause
packages/core/src/handlers/config.ts:162	redundant non-null assertion on `resolution!` immediately after the `if (why)` guard (why is non-null only when resolution is non-null) | low | verified | bind the guard: `const why = resolution ? agentRefusal(...) : null; if (resolution && why) throw ...` or narrow via `if (why && resolution)`
packages/core/src/handlers/models.ts:224	writeItems for agents.yaml only checks length change, so a same-count rename/repoint (e.g. agent id change with identical item count) would skip persisting the user file while the role/channel writes below it do persist | low | unverified (unit test: run handleModelsRefresh where diffModels/applyDecisions renames an agent with unchanged item count and assert user agents.yaml is rewritten (not run; the pure helpers in @stewart/setup were not opened)) | pass a content-comparison predicate (as lines 225-226 do) instead of `res.agents.length !== docs.agents.length`
packages/core/src/handlers/chat.ts:17	`core.deps.ids ?? counterIds()` fabricates a fresh id generator when deps.ids is absent — a stateless default inside a handler, so slash-run ids would restart at 1 per call if that path is ever hit | low | unverified (search CoreDeps construction sites for an absent `ids` and inspect @stewart/kernel counterIds semantics (not run)) | make ids required on CoreDeps (Core already constructs one in its constructor, so the handler should read core.ids or the Core should expose it)
modules/tools/src/process.ts:17	Duplicated output-capture + MAX_COMMAND_OUTPUT truncation + abort/killTree/listener-removal block between GetDiff.execute and RunTerminal.execute | low | verified | Extract a runCommand(argv, cwd, signal, host) helper in this file (or toolBase) returning { output, code, cause }
modules/tools/src/media.ts:21	Redundant guard: `st.size > IMAGE_LIMITS.maxReadBytes` (50MB) always precedes the `st.size > IMAGE_LIMITS.maxBytes` (5MB) throw for the same file, so the maxReadBytes branch's error message is unreachable | low | verified | Keep only the maxBytes check for ReadImage, or read the image and delegate to normalizeImages from @stewart/context which already owns both limits
modules/tools/src/projectPaths.ts:40	Suggestion heuristic accepts any filename where one basename starts/ends with the other (min length 4), so `abc.txt` would suggest `abc.txt.bak`; the guard against false positives is only `hits.length === 1` | low | unverified (Behavior on real listings was not exercised; reading of suggest() and its consumer fsWrite.ts notFound shows the shape only) | Require a shared token boundary or length ratio between name and candidate (e.g. candidate.length >= name.length - 3) before counting a hit
modules/tools/src/types.ts:227	registerProvider silently fabricates a generic `{ kind: "other", category }` preview for gated tools whose provider supplies no preview, so the user approves an opaque 'other' action with no description of what will run | low | verified | Make ToolProvider.preview required for requiresApproval tools, or render the provider/tool name into the preview text so the approval is informed
packages/core/src/handlers/util.ts:65	quadratic applyProbes: nested loop scans the entire probeCache for each channel, O(channels x cache size) | low | verified | Build a Map keyed by channel id once (group probeCache entries by the key prefix before the channel loop), or index the cache once and look up per channel/model
packages/core/src/handlers/setup.ts:17	module-level `sessions` Map keyed by projectId is never pruned; a SetupSession (plus its scratch state) is retained for the process lifetime for every project ever touched | low | unverified (Memory-impact not measured: no runtime heap observation or leak test exists for the sessions map; only code reading (no delete outside sessionFor replacement) was done) | Delete the entry in handleSetupSessionCancel/handleSetupApprove/handleSetupUndo terminal paths, or add a TTL/LRU bound on the map
packages/core/src/handlers/setupProbe.ts:58	deferred scratch-dir cleanup scheduled via `void settled.then(cleanup, cleanup)` is fire-and-forget: if the engine process is killed, the promise may never settle and `${stateDir}/smoke/<uuid>` leaks | low | unverified (Leak hypothesis: not verified whether the engine settle promise can hang indefinitely (depends on smokeClaude/@stewart/engines internals, not read here) or whether any startup sweep removes stale smoke dirs) | Add a max-age sweep for `smoke/` dirs on probe start, or bound settled with a timeout that forces cleanup
packages/core/src/handlers/qualify.ts:75	snapshot `detail` is `q.agent?.detail ?? q.function?.detail`: when both fail, only the agent detail is surfaced to the wizard probe | low | unverified (Impact depends on how the SetupProbeRunner consumes the returned detail; consumer not read) | Combine both details (e.g. join with '; ') so a failing function suite is not masked when the agent suite also failed
packages/core/src/handlers/setup.ts:13	one-line `ctxFor` wrapper only used once (line 142); `sessionFor` already returns the ProjectCtx, so the indirection is redundant | low | verified | Drop ctxFor and call `core.ctx(p.projectId)` directly in handleSetupApprove, or reuse the ctx from sessionFor
packages/evals/fixture/base/src/cart.js:3	planted bug (fixture): discount rate applied twice (discounted * (1 - rate) again) | low | verified | none — intentional eval target for task r-review-file/r-review-folder in packages/evals/src/tasks.ts; do not fix
packages/evals/fixture/base/src/range.js:3	planted bug (fixture): loop bound i < end - 1 is off by one, dropping the last element | low | verified | none — intentional eval target for task e-fix-failing-test (test/range.test.js asserts end-exclusive range); do not fix
modules/slash/README.md:4	stale doc — README names the public surface as modules/slash/src/index.ts but the actual facade is modules/slash/src/api.ts; modules/slash/src/index.ts does not exist on disk | low | verified | Update README line 4 to reference modules/slash/src/api.ts (or rename api.ts to index.ts if a single entry file is preferred).
modules/tasks/src/changes.ts:69	duplication — the commit-tree args array is built as `base ? [a, b, '-p', base, c] : [a, b, c]`, duplicating the common prefix and the -m label expression | low | verified | Build incrementally: `const args = ['commit-tree', tree]; if (base) args.push('-p', base); args.push('-m', msg);`
modules/tasks/src/changes.ts:161	hypothesis — `name.split('/').pop() ?? name` assumes `files.list` returns only immediate children of `sub`; if the host ever returns nested paths this would delete the wrong file | low | unverified (Required check: inspect the `HostPort.files.list` contract in the kernel module and confirm it returns flat immediate-children; run a unit test calling disposeTracker on a fixture tree containing nested entries.) | Guard with a basename-style assertion, or use `c.host.files.delete(sub)` for whole-subtree removal if the port supports it.
modules/tasks/src/changesManifest.ts:51	hypothesis — base-manifest id is `base-<count+1>`; if `disposeTracker` leaves an orphaned `base-2.json` (e.g. killed mid-delete), the next `manBegin` would compute `base-2` and overwrite the surviving file. `writeAtomic` mitigates torn writes but not id-reuse. | low | unverified (Required check: add a test that pre-creates an orphaned `base-2.json` without a matching manifest, calls manBegin, and asserts no overwrite of the existing file; or audit all disposeTracker call sites for partial-failure paths.) | Pick a monotonic id (e.g. max existing numeric suffix + 1) instead of count + 1, or include a timestamp/uuid segment.
modules/tasks/src/changes.ts:131	hypothesis — `inState` double-checks both absolute and relative stateDir prefixes; the relative branch depends on `path.relative(p.cwd, p.stateDir)` behaving as expected across drive letters / UNC paths on Windows | low | unverified (Required check: unit-test `inState` with cwd and stateDir on different drives/UNC roots; or drop the relative branch if `stateAbs` alone is proven sufficient for every host.) | Extract into a small helper with a unit test covering absolute, relative, and cross-drive cases.
packages/evals/src/configStore.ts:8	swallowed errors: readdir/readFile on the skills dir both fall back silently (.catch(() => [])), so a permission error in skills/ is indistinguishable from no skills | low | verified | log or record the catch reason (e.g. console.warn with err.code) while keeping the empty fallback, so a real read failure is observable
packages/evals/src/kit.ts:28	no dedicated unit tests: kit.ts has no test of its own (parsePorcelain/sh/combinators/planCompleted) — coverage comes indirectly from tasks.test.ts reference-solution runs and tasks' sh usage | low | unverified (Verified by search that packages/evals/test contains no direct imports of kit.ts exports; that indirect task-based execution actually meets the 90% line gate was not run (vitest with coverage unavailable to the read-only auditor).) | add a focused test file (e.g. proposed: packages/evals/test/kit.test.ts) covering parsePorcelain edge cases (renames, quoted paths, ignored dirs) and replyHas negative-index handling
packages/evals/src/runner.ts:52	swallowed errors: approval auto-grant and question auto-answer dispatch failures are silently dropped via .catch(() => {}); a failing channel would silently leave the eval hanging until timeout | low | verified | log the caught error (opts.log or EventLog.events) so a broken auto-answer is diagnosable instead of surfacing as a generic run timeout
packages/evals/src/runner.ts:120	untested code: startCore is never exercised directly (all tests inject deps.startCore), so Core wiring, projectConfig binding and attachProject are only covered by manual runs | low | verified | add a smoke test that constructs Core against a temp workspace, or at least assert startCore returns a dispatch that reaches the same EventLog
packages/evals/src/swebench/run.ts:123	untested branch: deps.exec injection fallback never exercised in tests (all 12 attempt() runs used nodeExec); untested rmi path (line 139, falsecount=1) is an unguarded await that could reject and drop the instance result | low | verified | test runInstance with a fake Exec to cover the injection seam; wrap removeImage in try/catch (non-fatal) so a failed docker rmi cannot turn a completed run into an error
packages/evals/src/swebench/main.ts:80	untested branch: deps.run injection used by main is never exercised (only the runInstance default path is covered); bottom self-run guard (line 93) is untestable in-process | low | unverified (no direct line count visible in coverage/clover.xml for main.ts:80; would require re-running vitest with coverage (denied for read-only auditor role)) | add a main() test that injects deps.run to cover the pool+resultsDir wiring; leave the CLI guard as-is
packages/evals/src/swebench/docker.ts:53	unguarded side effect: removeImage awaits docker rmi without try/catch; called from run.ts:139 on the result path, so a docker failure after a completed run can reject and be misreported as an instance error | low | unverified (static read of docker.ts:52-54 and run.ts:139; no docker environment available to observe a failing rmi (vitest run denied for read-only auditor role)) | catch and log rmi failures (the run result is already final)
packages/evals/src/swebench/docker.ts:31	leak risk: on timeout the timer SIGKILLs the docker CLI child, but the remote docker daemon may keep the container running; runEval compensates only on the timedOut path (line 102), not on other child death modes | low | unverified (code-path reasoning only (docker.ts:29-38, 97-104); docker runtime behavior not observed) | accept as-is (compensation exists for the common case) or also docker rm -f r.name on any non-zero exit in runEval
packages/webview/src/App.tsx:27	possible dead re-export: export { fmtElapsed } from "./ChatView.js" has no consumer inside packages/webview (fmtElapsed is used only within ChatView.tsx) | low | unverified (searched packages/webview for consumers; missing check: repo-wide grep across all packages (vscode extension sources) for an import of fmtElapsed via the App module) | remove the re-export if no external package imports App for fmtElapsed; add an export map if it is intentionally public API
packages/webview/src/bridge.ts:218	listener leak (benign): detectBridge's VS Code path adds a 'message' window listener with no removal; a second onMessage call would stack listeners | low | unverified (code shows no cleanup; missing check: confirm state.ts (or caller) invokes onMessage only once per webview document) | store the listener and expose an offMessage/dispose, or document that onMessage is called exactly once per webview lifetime
packages/protocol/src/index.ts:224	duplication: METHOD_REGISTRY restates all 49 CoreRequests keys as an exact-key mirror type; the runtime METHODS array is redundant with the compile-time guarantee | low | verified | derive the registry from the interface shape (e.g. declare const METHOD_REGISTRY satisfies { [K in keyof CoreRequests]: true }) or drop the runtime array if no consumer needs it
packages/protocol/src/index.ts:280	unused export: jsonRpcRequestSchema/jsonRpcResponseSchema/jsonRpcNotificationSchema have no in-repo importer; actual JSON-RPC framing lives in packages/sidecar/src/rpc.ts (not in scope) with its own hand-rolled types | low | verified | if intended as the shared wire contract, move framing through these schemas; otherwise delete
packages/sidecar/src/host.ts:82	swallowed error: killTree catches every failure of host.proc.killTree and resolves silently, so a failed kill of a running process tree is invisible | low | verified | re-throw (or at least record via host.log) on unexpected failure; keep silent handling only for handle-already-dead
packages/evals/src/tasks.ts:21	silent error path: json() helper returns false on any JSON.parse failure, so an unparseable file indistinguishably fails the check without hinting that parsing failed | low | verified | distinguish parse failure from predicate failure in the failure message (e.g. pass what to a two-outcome check or prefix evidence)
packages/webview/src/ChatView.tsx:111	dead re-export: fmtElapsed is exported from ChatView and re-exported from App.tsx:27, but the only caller is local (ChatView.tsx:137); no other file imports fmtElapsed (coverage html files are build output) | low | verified | Remove `export` from fmtElapsed in ChatView.tsx and delete the `export { fmtElapsed } from "./ChatView.js"` line in packages/webview/src/App.tsx unless the package public API intentionally exposes it
packages/webview/src/Composer.tsx:11	duplication: SIGNATURES table + sniffType (lines 11-23) is a verbatim re-implementation of modules/context/src/sniff.ts sniffImage (PNG/JPEG/GIF signatures and RIFF+WEBP@8 check); the code comment admits 'Duplicated from core on purpose', so the two copies can silently drift (webview copy already lacks image/bmp) | low | verified | If the webview bundle cannot import @stewart/context, extract the shared sniff table into a dependency-free module (or a protocol-level constant) used by both; if it can, import sniffImage instead of the local copy
packages/webview/src/composerController.ts:39	cohesion/hidden coupling: submit() steers on Enter for any busy run except text whose first token matches a slash command (knownSlash, lines 59-64); a user typing an unknown '/foo' during a run gets a normal chat.send while a known '/command' is steered into the active run — the two slash classes behave differently and the intent is not documented | low | unverified (no test or doc found justifying the knownSlash steer asymmetry; would need a check of the chat.steer engine-side contract (modules side) and an interaction test for Enter-with-'/known' vs '/unknown' during a busy run) | Document in the submit() JSDoc why known slash commands steer (e.g. they must reach the lead), or route all slash-prefixed text consistently (steer or send-now)
packages/webview/src/removalImpact.ts:10	Mirror drift: boundRoles counts a role as bound only via agent/secondary, but core cascadeRemoval (modules/setup/src/cascade.ts:49-52) also resets roles whose legacy `chain` field references a removed agent | low | verified | Add the legacy chain binding to the impact preview (or confirm legacy `chain` rows no longer exist and document why it can be ignored), so the Settings remove-impact matches the cascade that actually runs
packages/webview/src/rolesSection.tsx:21	Mirror drift: agentsForRole requires version >= QUAL_MIN (2) and, for a missing version, (q.version ?? 0) is stricter than core qualPassed, which treats an undefined version as failing only q.version >= 2 with the same nullish result — the stricter-than-core semantics were previously confirmed acceptable, but the two implementations are kept in sync by convention only | low | verified | Have the bridge forward a per-candidate qualified boolean (passed + min-version-checked) so the webview stops re-implementing the qualification predicate
packages/webview/src/rolesSection.tsx:115	Duplicated state machine: activeLeadId hand-mirrors core resolveActiveLead (modules/roles-skills/src/activeLead.ts:23) with identical resolution order; already called out in docs/archived_v3/GOLDEN_STEPS_NOTES.md:37 and prior health reports | low | verified | Have the core/bridge expose the resolved active-lead id in the roles summary so the webview renders it instead of recomputing it
packages/webview/src/rolesSection.tsx:86	Duplication: toggleSkill and needsWrite are copy-pasted between RoleCard (lines 86-91) and NewRoleCard (lines 146-153); previously recorded in docs/health_reports/2026-12-05-code-health.md:60 | low | verified | Extract the shared toggleSkill/needsWrite logic (e.g. a small useRoleSkills helper or a shared prop) used by both RoleCard and NewRoleCard
packages/webview/src/markdown.tsx:25	Inline-italic parser precision: singleStar/italicSpan close on the next literal '*' (line 55), so nested emphasis like `*a **b** c*` is parsed as `a **b` rather than the full span; a deliberately small subset, and no crash/HTML-injection risk | low | unverified (Missing check: run the webview test suite (pnpm -r test, packages/webview) with an inline-markdown case like '*a **b** c*' to confirm the actual rendered output before treating this as user-visible) | Document the emphasis subset explicitly in the file header, or close italics at the next non-paired star; add a parser unit test pinning the behavior
packages/webview/src/stateReplies.ts:126	dead/legacy code: settleQualify (legacy counter latch) and its only caller path (onQualifyBulk lines 110-113) have 0 test hits in the checked-in coverage artifact and remain only as a fallback for a 'legacy bulk latch' the code no longer produces | low | verified | delete settleQualify and the `pending === undefined` branch in onQualifyBulk, or add a test for the legacy-latch path if it is still reachable from the sidecar
packages/webview/src/wizardDeepThink.ts:40	magic number: 1000000000 used as a ranking weight to dominate the contextTokens term; the scale contract (must exceed any realistic context-token count) lives only in the surrounding comment | low | verified | extract a named constant (e.g. REASONING_RANK_WEIGHT) with a comment tying it to the maximum plausible contextTokens, or rank with a tuple/primary-key comparison instead of a numeric blend
packages/webview/src/runFinished.ts:88	redundant no-op spread: settledPlan already copies gen via object spread | low | verified | delete the spread; settledPlan's {...plan} preserves gen
packages/webview/src/settingsEditor.tsx:52	type cast `settings as object` hides a type gap with useForm's parameter | low | verified | broaden useForm's parameter type (e.g. Record<string, unknown>) and drop the cast
packages/webview/src/SettingsView.tsx:152	dense nested ternary chain in statusText | low | verified | extract statusParts() returning fragments and join
packages/webview/src/SettingsView.tsx:180	renderExtra wraps a single conditional in an empty Fragment | low | verified | return the conditional directly
packages/webview/src/security.ts:31	destructure shadow `{ security: _old, ...rest }` duplicates the loop's own security field read | low | verified | inline a small omitSecurity(c) helper
packages/webview/src/runFinished.ts:84	four-deep call nesting finishedItems → appendOutcome(applyFailure(markRunItem(...))) hurts readability | low | verified | assign one local per stage
packages/webview/src/segments.ts:28	closeSegment special-cases last index rather than matching by runId/streaming | low | unverified (no call site examined showing a non-trailing assistant segment for the same run) | if mid-list segments are possible, match on itemRunId(i)===runId && i.streaming
packages/webview/src/SetupWizardModel.ts:25	useState initializers read props (channels, settings) once at mount; later config reloads won't re-seed source/excluded | low | verified | document the init-once contract on useWizardInputs or reset via a useEffect keyed on a run-generation id
packages/webview/src/SetupWizardModel.ts:41	useWizardInputs returns ~20 loose keys; consumers destructure from a large spread | low | verified | group return into {channelForm, evalPrefs, derived} (already partially done via sub-hooks)
packages/webview/src/state.ts:101	dead return: onInbound does `return this.queue.result(m)` and `return this.composer.onSteerResult(m)` for void-returning calls | low | verified | Drop the return keyword so the void calls read as statements
packages/webview/src/state.ts:292	implicit contract: nextSegmentId is called with the items array that already includes the open segment (isOpenSegment returned true on the last item one line above), relying on the helper to skip the existing same-run id | low | verified | Pass the run's existing id explicitly or document in segments.ts that the caller's items include the current segment
packages/webview/src/stateHandlers.ts:185	the 'duplicate / stale event' no-op guard in onPlanSettled (live === -1 && no milestones) is the trickiest branch of the 20-branch function and is only reachable via event replay | low | unverified (run `pnpm -r test` (vitest in packages/webview) — Node execution was denied for the read-only auditor role, so suite pass/freshness is unconfirmed) | Cover it explicitly in a replay scenario test (a duplicate-after-no-op test already exists in packages/webview/test/stateHandlersPlan.test.ts:72; add one for plan with milestones already settled in transcript)
packages/webview/src/SetupWizardViews.tsx:141	StepSwitch renders seven mutually exclusive step conditionals keyed by m.step; an invalid step renders nothing silently | low | verified | Replace with an exhaustive switch (or array of step components) so unknown steps fail visibly in typecheck
packages/webview/src/state.ts:17	state.ts re-exports State/CostState/etc from stateTypes.js purely for import indirection; both modules exist so imports can be ambiguous for new readers | low | verified | Either consolidate type definitions into state.ts or remove the re-export barrel and import from stateTypes.js directly
scripts/check-boundaries.mjs:18	dead code in main path: findViolations' size branch is neutralized by maxLines: Infinity (line 84) and its layer branch is unexercised because scripts/boundaries.json's map is empty (per header comment); only its unit tests exercise it | low | verified | either route main() through findViolations for the layer rule or drop the size branch; keep the function only if the layer map will be populated
scripts/analyze-debug-log.mjs:118	fragile argv parsing: file chosen via indexOf of the previous flag, breaks on repeated flags or reordered --gap values | low | unverified (no execution with a pathological argv (e.g. '--gap 5 --gap 10 log') was performed to demonstrate a misparse) | parse flags in a single loop (e.g. a small hand-rolled parser or node:util parseArgs)
scripts/check-boundaries.mjs:24	import detection regex matches only double-quoted relative imports; single-quoted imports escape the layer rule | low | unverified (no test or run with a single-quoted relative import in packages/core/src was performed; the finding is shape-based and was reported in prior health reports) | make the regex quote-agnostic (from\s+["']\.["'])
scripts/sync-version.mjs:42	sequential writes to 4 files with no rollback/atomicity — mid-loop failure leaves the repo half-versioned | low | verified | write to temp files then rename, or fail-then-restore the already-updated files on write error
scripts/run-vitest.mjs:43	silent fallback: if no nvm node >=20 and execPath is <20, runs the best-but-stale node (or execPath) with no warning | low | verified | log a warning (or refuse) when the chosen node is below the required major version
scripts/complexity-scan.mjs:33	countBranches recurses through the whole function subtree with no FN() boundary (unlike check-functions.mjs:40 which stops at nested functions), so branches inside nested arrow functions/inner fns are folded into the outer function's count | low | unverified (code path read and confirmed to lack an FN boundary; the actual inflation on this repo's code was not measured because running scripts/complexity-scan.mjs is not permitted for the read-only auditor role) | stop recursion at nested function nodes (same FN guard as check-functions.mjs) so each function is measured independently
scripts/complexity-scan.mjs:78	hard-coded branch threshold 8 and report cutoffs 10/15 (lines 78, 92-93) with no config source, while the project's real limits live in scripts/functions.json | low | verified | read thresholds from scripts/functions.json (or take them as CLI args) instead of magic numbers
scripts/gen-update-feed.mjs:20	since-build="261" is hard-coded; an IntelliJ platform bump requires editing the script (test scripts/gen-update-feed.test.mjs:12 pins it) | low | verified | accept since-build as a CLI arg with 261 as default
scripts/rewrite-imports.mjs:11	suffix is interpolated into a RegExp but only '.' is escaped (suffix.replace(/[.]/g, '\.')); any other regex metacharacter in the suffix (e.g. 'channels/types.v2') injects pattern semantics into the import matcher | low | verified | escape the whole suffix with a proper regex-escape (e.g. suffix.replace(/[.*+?^${}()|][\]\\]/g, '\\$&'))
scripts/check-docs.mjs:14	module-table parsing depends on the exact markdown shape '| `name` | N |' (line 14) plus fixed heading constants; a doc reformat yields 'missing row for ...' errors rather than a 'table not found' diagnostic | low | verified | validate that at least one table row parsed (and that the §1a heading is present) and report 'module table not found' distinctly from per-module mismatches
scripts/new-module.mjs:21	new module package.json pins exact devDependency versions (typescript 5.9.3, vitest 3.2.4, @types/node 22.19.0); these will drift from the rest of the workspace as it upgrades | low | unverified (drift against the current workspace lockfile/other modules was not checked (read-only audit, no cross-module version diff run)) | derive the pinned versions from an existing workspace module's package.json at creation time, or use workspace-compatible ranges