# Stewart

Cross-IDE AI assistant (v2 rebuild): shared TS core, VS Code + JetBrains hosts, configurable channels/agents/roles/skills.

## Hard Rules
- Always be brief and concise
- Keep `docs/ai_docs/ARCHITECTURE_NOW.md` current: update it in the same commit as any change to modules, run paths, protocol, config or host wiring.
- Never push to origin. User will always push to origin.
- Always save health checks / health reports to the `docs/health_reports/` folder (not `.stewart/reports/`), named `<YYYY-MM-DD>-<kind>.md` (e.g. `2026-12-09-project-health.md`; same-day re-runs get a `-v2` suffix).

## Commands
- Install deps: `pnpm install`
- Build all: `pnpm -r build`
- Tests: `pnpm -r test`
- Typecheck: `pnpm -r typecheck`
- Module boundaries: `pnpm check:layers` (manifest layers, single `.` export, per-module dep-count ratchet `scripts/deps.baseline.json`; `--report` lists counts, `--update` accepts), `pnpm check:boundaries` (file size, all packages: >300 requires an explicit softAllow entry, >500 fails; stale softAllow entries fail; `forbidden` pattern rules, e.g. raw `modelCaps` reads), `pnpm check:cycles` (dependency-cruiser), `pnpm check:tsrefs` (tsconfig references; fix with `node scripts/sync-tsrefs.mjs`), `pnpm check:docs` (ARCHITECTURE_NOW version + module table vs code), `pnpm check:functions` (per-function limits: ≤40 code lines, complexity ≤10, depth ≤3, ≤4 params; baseline `scripts/functions.baseline.json` is empty, any offender fails; `--report` lists worst, `--update` drops fixed entries); all run in CI
- Coverage: `pnpm test:coverage` (per package ≥90% line, ≥80% branch)
- Version bump: `pnpm version:set <x.y.z>` (all version sites at once; `check:docs` still guards drift)
- pnpm is at `~/.nvm/versions/node/*/bin` (add to PATH); per package alternative: `cd modules/<name>` (or `packages/<name>`) then `./node_modules/.bin/vitest run` (tests), `./node_modules/.bin/tsc -p tsconfig.json --composite false --noEmit` (typecheck), `./node_modules/.bin/tsc -p tsconfig.json` (build). After changing any sidecar dep, re-bundle + repackage: `cd packages/sidecar && ./node_modules/.bin/tsc -p tsconfig.json && ./node_modules/.bin/esbuild src/main.ts --bundle --format=cjs --platform=node --outfile=dist/sidecar.cjs`, then `./gradlew buildPlugin` → `build/distributions/stewart-X.Y.Z.zip`.
- New module: `node scripts/new-module.mjs <name> "<purpose>"`, then add it to `scripts/layers.json` and fill its `README.md`
- JetBrains: `./gradlew test koverVerify buildPlugin`; JCEF e2e: `./gradlew test -Pe2e` (needs display/xvfb)
- Build + install: `./scripts/build-install.sh`

## References

Active plans:
- Atlassian integration (built M1–M7, 2026-12-06): `docs/ATLASSIAN_INTEGRATION_PLAN.md` — Jira/Confluence Cloud access via API token (Basic auth; browser SSO deferred: Atlassian 3LO needs a client secret); `@stewart/atlassian` module (layer 6) + lead-only `jira_*`/`confluence_*` tools (reads + read helper `jira_move_status` (live transitions → `jira_status` prompt → returns the transitionId for the gated `jira_transition`; no write) + gated `jira_comment`/`jira_transition`/`jira_create_issue`/`jira_edit_description`/`jira_edit_summary` writes, per-issue category `ATLASSIAN:<KEY>` — create uses bare `ATLASSIAN`, D21 conversation grants), Settings → Integrations card; `atlassian_connect` tool for the "no access → prompt → connect" flow; `atlassian-plan` skill (v2, ASD-5) so a referenced Jira issue becomes a milestone plan: always offers to interrogate the plan after it is written (runs only on the user's yes), offers the `jira_move_status` status move at plan time and at build end, and for ticket work offers a branch from the current branch and commits on it when done (never pushes); Stewart's own tickets live in the "AI Software DLC" Jira space, prefix `ASD-`; as-built: `docs/ai_docs/ARCHITECTURE_NOW.md` §3k + `PERMISSIONS.md` §External writes; buildable spec: `docs/ATLASSIAN_INTEGRATION_DESIGN.md`.
- ACP channel plan (proposed): `docs/ACP_CHANNEL_PLAN.md` — generic Agent Client Protocol channel/engine (`devin acp` first target); spike questions, file checklist, test plan.
- JetBrains webview routing (implemented, 2026-12-06): `docs/JETBRAINS_WEBVIEW_ROUTING_PLAN.md` — fix the Refresh Agents JCEF freeze with bounded dispatch, link-scoped requests, disposal-safe replies, and explicit health gates; as-built in `docs/ai_docs/ARCHITECTURE_NOW.md` §1 JetBrains entry.
- Project-health mitigation (H2/H1/M3/M5/M6/7A/7C-host/7F/7D + Kotlin path dedup built 2026-12-09; 7B built 2026-12-09, sidecar `attached` Set won't-fix): `docs/PROJECT_HEALTH_MITIGATION_PLAN.md` — §11 is the source of truth.
- Secret policy refactor (built, gaps open): `docs/SECRET_POLICY_REFACTOR_PLAN.md` — line-level redaction, persistent agent context, detector overhaul; buildable design spec: `docs/SECRET_POLICY_DESIGN.md`.

`docs/ai_docs/` — living as-built docs:
- Architecture now: `docs/ai_docs/ARCHITECTURE_NOW.md` — living description of the code as built (modules, run paths, model facts, gaps). Always kept current.
- Progress: `docs/ai_docs/PROGRESS.md` — milestone status table; update on every milestone commit.
- Compatibility: `docs/ai_docs/COMPATIBILITY.md` — platform matrix, pinned tool versions, verifyPlugin result.
- Evals: `docs/ai_docs/EVALS.md` — outcome eval suite (`packages/evals`), how to run, recorded pass rates per build step.
- Debug logging: `docs/ai_docs/DEBUG_LOGGING.md` — settings, log format, redaction, retention, provider coverage.
- Images: `docs/ai_docs/IMAGES.md` — image attachments (paste/drop/picker//image), provider wire formats, vision gate, persistence, known gaps.
- Permissions: `docs/ai_docs/PERMISSIONS.md` — categories, effective rule, grant granularity, unparseable constructs, scopes, revoke paths, storage.
- Releasing: `docs/ai_docs/RELEASING.md` — VSIX packaging, per-OS bundled-Node zips, CI/release workflows, secrets-gated signing/publishing.
- Setup wizard: `docs/ai_docs/SETUP.md` — steps, assignment engine, protocol, gaps.
- Handover: `docs/ai_docs/HANDOVER_2026-11-16.md` — health gate status, spawn stdin/retry build (notes item 3), open items from `docs/notes_2026-11-16.md`.
- Health reports: `docs/health_reports/` — dated repository code-health scores and verification results.

`docs/archived_v3/` — completed v3-era plans and builds:
- New design (accepted; steps 0–6 built as v3.0.0; audit and fixes recorded in §8): `docs/archived_v3/NEW_DESIGN_2026-11-13.md` — log evidence of run failures, root causes, and the replacement design: one lead agent per session, engines (native tool loop, Claude Code as full agent), roles as delegated profiles, model chains with escalation, code-run checks, eval-gated build order; §9 design revision built (one task runner, change tracker, code-driven plans, single policy)
- Health-check reliability plan (implemented): `docs/archived_v3/HEALTH_CHECK_RELIABILITY_PLAN_2026-11-18.md` - remediation for the 2026-11-17 BulkOnline run: report contracts, check execution, coverage, framework reads, recovery and evidence.
- Chat segments plan (implemented): `docs/archived_v3/CHAT_SEGMENTS_PLAN_2026-11-19.md` — webview run segmentation: assistant segments per run, Q&A items, paragraph break, `:final` output block.
- Channel limit plan (implemented): `docs/archived_v3/CHANNEL_LIMIT_PLAN_2026-11-19.md` — per-channel delegate admission, limiter state kept across reloads, atomic slot handoff.
- Role primary/secondary plan (implemented): `docs/archived_v3/ROLE_PRIMARY_SECONDARY_PLAN_2026-11-20.md` — role `agent`+`chain` replaced by primary `agent` + optional `secondary` (two drop-downs), legacy `chain` migrated on load via `migrateRoleChain`, wizard/assign/admission aligned.
- Business policy plan (implemented B1–B7; see ARCHITECTURE_NOW §3h): `docs/archived_v3/BUSINESS_POLICY_PLAN_2026-11-20.md` — outbound content rules (passwords, privacy) per channel, merged with the policy layer at the seam; `@stewart/business-policy`, global `security` settings + per-channel override (Settings > settings > Security, channel editor); build order B1–B7.
- Business layer stub (superseded by the business policy plan): `docs/archived_v3/business_layer_2026-11-16.md`
- Slash commands refactor plan (implemented S1–S4; S5 optional, not built): `docs/archived_v3/SLASH_COMMANDS_REFACTOR_PLAN_2026-11-19.md` — new `@stewart/slash` module, one file per command, `SlashSessionPort`, registry with duplicate/alias check, central error capture, `slash.list` + composer autocomplete; build order S1–S5.
- Model refresh plan (implemented): `docs/archived_v3/MODEL_REFRESH_PLAN_2026-11-20.md` — `models.refresh` re-discovers channel models and reconciles `agents.yaml` via `ask_user` question cards: unreachable channel keep/retry/disable/remove, batch-add new agents, per-agent removal with role unbind; pure diff/apply in `@stewart/setup`.
- Removal cascade (implemented): `docs/archived_v3/REMOVAL_CASCADE_PLAN_2026-11-23.md` — channel removal removes its agents, agent removal resets bound roles (promote surviving secondary), Settings id rename re-points references; `config.set` cascade, wizard, inline confirm, tests (see ARCHITECTURE_NOW §3i).
- Deep-thinking divert plan (implemented): `docs/archived_v3/DEEP_THINK_DIVERT_PLAN_2026-11-24.md` — end-to-end `effort`, capability-aware loop-guard divert, `settings.escalation`, wizard Deep thinking step; as-built in ARCHITECTURE_NOW §§3a/3b/5.
- Native loop split plan (implemented): `docs/archived_v3/NATIVE_LOOP_SPLIT_PLAN.md` — `nativeLoop.ts` split into `nativeModel` / `nativeToolExec` / `nativeBudget` / orchestration; as-built in ARCHITECTURE_NOW §3.
- Citation path policy plan (implemented): `docs/archived_v3/CITATION_PATH_POLICY_PLAN.md` — `cites` check false positives (enumeration, short-forms, JSON free-text) + path policy for out-of-project citations: enumeration split, short-form/remount auto-fix, `proposed:` markers, `project-root` context injection in targeted repair, `EXTERNAL_CITES` approval gate for external paths; buildable spec: `docs/archived_v3/CITATION_PATH_POLICY_DESIGN.md`.
- Sidecar self-heal plan (implemented): `docs/archived_v3/SIDECAR_SELF_HEAL_PLAN_2026-11-25.md` — JetBrains "Sidecar not running": Node 22 resolve/download, `sidecar.ready` late bootstrap, `STEWART_NODE`; as-built in ARCHITECTURE_NOW §1.
- Mid-run guidance plan (implemented): `docs/archived_v3/MID_RUN_GUIDANCE_PLAN.md` — `Enter` steers the active run (`chat.steer`), `Ctrl+Enter` queues a follow-up turn.
- Harness efficiency plan (built E1–E7, E7 re-probe not built; replay measurement pending): `docs/archived_v3/HARNESS_EFFICIENCY_PLAN.md` — reasoning control for openai-compatible channels, compaction fit/hysteresis, window-aware tool caps, re-read guard, exploration nudges, heavyAgent; from `docs/investigations/SLOW_RUNS_2026-11-25.md`; as-built in ARCHITECTURE_NOW §3j.
- Harness efficiency plan 2 (built F1–F3, F4 not built): `docs/archived_v3/HARNESS_EFFICIENCY_PLAN_2.md` — from the 2026-11-26 health-check log: transient-error retry/first-token deadline (504 escalated straight to Claude), E2 reasoning field unset so inert, lead hand-batching instead of `health_report`.
- Golden steps pipeline spec: `docs/archived_v3/GOLDEN_STEPS_SPEC.md` — pipeline mechanics: artifact contracts with provenance, checkpoints C0–C9 + human gates H1–H3, refactor-first health policy, loop tripwires, skill sources.
- Golden steps, roles and skills: `docs/archived_v3/GOLDEN_STEPS_ROLES_SKILLS.md` — 12-step build pipeline mapped to 7 roles; Stewart binding (role lifecycle, lead resolution, degraded rosters); skills ship in `roles-skills` (`pipelineSkills.ts`).
- Golden steps audit notes (2026-11-28): `docs/archived_v3/GOLDEN_STEPS_NOTES.md` — doc-vs-code audit of both golden docs: verified-built list, gaps (runner absent, provenance hole, compaction contract, invisible fallback lead), suggested priority; resolution section records what is now built (roster-aware skill, cleanups).

`docs/archived_v2/` — superseded or completed v2-era plans and builds:
- Modular design: `docs/archived_v2/MODULAR_DESIGN.md` — layered modules (§3 as-built table), surfaces, health rules, enforcement, migration order (steps 0–8 done), §11 sketch-vs-build deviations.
- Refactoring: `docs/archived_v2/REFACTORING.md` — healthy-code refactor targets, strategies, behavior-preservation constraints, function-limit refactor notes.
- Project health check: `docs/archived_v2/PROJECT_HEALTH_CHECK.md` — orchestrated whole-codebase code-health run (ListCodeFiles inventory, batched reviewer dispatch, submit_health/health_report verbs).
- Architecture refactoring: `docs/archived_v2/ARCHITECTURE_REFACTORING.md` — R1 model profile + agent-session builder, R2 one run pipeline, R3 integrated context compaction.
- Fault recovery: `docs/archived_v2/FAULT_RECOVERY.md` — fault kinds, layers 0–2, continue question, scratch dir, settings, limits, log tags.
- Migration status (done): `docs/archived_v2/MODULAR_MIGRATION_STATUS.md` — verified state and what each §7 step landed; all steps 0–8 complete.
- §11 build (done): `docs/archived_v2/modular-design-refactor-num11.md` — audit, scoping of the §11 deviations, per-item status and commits.
- Architecture improvements (done): `docs/archived_v2/ARCHITECTURE_IMPROVEMENTS.md` — docs check, repo-wide file-size/fan-out gates, `run-contract`/`EffectiveConfig`/`v1-import` ownership, `RunFeature` plugins, `userCaps`/`capsFor` guard, setup-owned channel adds (built; deviations inline).
- Image attachments plan (done): `docs/archived_v2/2026-11-03-image-attachments.md` — implementation plan; as-built in `docs/ai_docs/IMAGES.md`.
- Setup wizard rewrite (done): `docs/archived_v2/2026-11-06-setup-wizard.md` — problem and rewrite plan; as-built in `docs/ai_docs/SETUP.md`.
- Rich UI status (done): `docs/archived_v2/RICH_UI_STATUS.md` — implementation history for the shipped webview Markdown/steps/files-changed rewrite; durable summary is in `ARCHITECTURE_NOW.md`.
- Handoff: `docs/archived_v2/HANDOFF.md` — post-M10 plans for the outstanding items (runIde check, AIF model list, Qwen edits + write verification, Ollama native tools, Visual Studio, Nemotron). Previous handoff text is in git history (`0ee6ce2`).
- Phase 2: `docs/archived_v2/PHASE2.md` — Phase 1 plan/build audit, missing items, and Phase 2 multi-layered agent roadmap (M11–M15).
- Code health: `docs/archived_v2/2026-11-07-code-health.md` — code-health skill + code-health-reviewer role plan (score / score+issues; Stewart heuristic rubric).
- Budgets + setup info: `docs/archived_v2/BUDGETS_AND_SETUP_INFO.md` — model-aware turn/time profiles (quick/normal/deep), task-size classifier, richer setup-agent inputs (proposed).
- VS Code feasibility: `docs/archived_v2/VISUAL_STUDIO.md` — target choice (VS Code), portable layers, host mapping, options, phased plan.
- Claude feasibility: `docs/archived_v2/CLAUDE_FEASIBILITY.md` — M1 gate for the Claude Code CLI transport.
- Fault recovery spec: `docs/archived_v2/2026-11-04-fault-recovery-design.md` — num_ctx per model, adjustable worker turn budgets, turn-limit continue question, split recovery, scratch dir.
- v2 rebuild architecture: `docs/archived_v2/ARCHITECTURE.md` — shared TS core + JetBrains sidecar, channels/agents/roles/skills, kept vs dropped v1 items.

`docs/archived_v1/` — v1 archive:
- Plan: `docs/archived_v1/PLAN.md` — architecture, agent levels, milestones, assumptions, open questions.
- Shim parity: `docs/archived_v1/SHIM_PARITY.md` — Python rev, function map, intentional differences, skipped tests.
- Debug retention plan: `docs/archived_v1/DEBUG_RETENTION_PLAN.md` — outstanding retention gaps and build steps.
- Bypass mode plan: `docs/archived_v1/BYPASS_MODE_PLAN.md` — per-category approval bypass, chat/always grants, sub-command matching (implemented).
- Rename plan: `docs/archived_v1/RENAME_PLAN.md` — AIJB Assistant → Stewart name map, persisted-key migration, steps, verification.
- Chat UX plan: `docs/archived_v1/2026-11-02-chat-ux.md` — right-aligned user bubbles, busy/active-role label, collapsible tool rows, Up/Down prompt recall.

## Conventions
- Stack: TypeScript pnpm monorepo (`packages/*` shared, `hosts/*` per-IDE); JetBrains plugin module in Kotlin added at M2.
- Docs live in `docs/`; add a reference here when adding one.
- New code always gets tests for both positive and negative cases.
- Every change ships tests (positive + negative). Coverage target ≥90% line, ≥80% branch; enforced per package by `pnpm test:coverage` in CI.
- Health reports go to `docs/health_reports/<date>-code-health.md` (dated, in the format of the previous reports), not `health_reports/` at the repo root.
- New tool-call formats: add to the TS parser with a verbatim fixture test.
