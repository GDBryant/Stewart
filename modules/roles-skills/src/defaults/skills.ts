import { GOLDEN_PIPELINE_SKILL } from "./goldenPipeline.js";
import { PIPELINE_SKILLS } from "./pipelineSkills.js";
import type { ShippedSkill } from "./shippedSkill.js";

export type { ShippedSkill };

export const DEFAULT_SKILLS: ShippedSkill[] = [
  ...PIPELINE_SKILLS,
  GOLDEN_PIPELINE_SKILL,
  {
    id: "spec-first",
    description: "Pin down the contract before planning implementation.",
    version: 1,
    body: `Before planning implementation, pin down the contract: inputs, outputs, error behaviour, and what the caller sees. If the request is ambiguous on the contract, list the interpretations and ask. A plan built on a guessed contract is waste.`,
  },
  {
    id: "investigate-first",
    description: "Locate code and trace causes before proposing changes.",
    version: 1,
    body: `Locate before you opine. Find the real code paths, trace the actual flow, and cite path:line for every finding. Distinguish what you verified from what you inferred. Report findings, not fixes.`,
  },
  {
    id: "code-search",
    description: "Search the codebase systematically: definitions, references, patterns.",
    version: 1,
    body: `Search in widening rings: exact symbol, then likely file names, then distinctive string literals, then structural patterns. Cross-check: a symbol found in one place usually has references elsewhere — follow at least one hop before concluding. Report path:line citations.`,
  },
  {
    id: "architecture-design",
    description: "Design module boundaries, interfaces and data shapes.",
    version: 1,
    body: `Design at the boundary: module responsibilities, public interfaces, data shapes, and failure modes. Follow the codebase's existing conventions unless there is a concrete reason not to. Write the design as a short note: decision, rationale, alternatives considered.`,
  },
  {
    id: "api-design",
    description: "Stable API and interface contracts.",
    version: 1,
    body: `Interfaces are contracts: name things after the caller's intent, keep the surface minimal, version what can change. Define error and edge behaviour in the contract, not as an afterthought. Prefer a small stable surface over a convenient one.`,
  },
  {
    id: "adr",
    description: "Architecture decision records: context, decision, consequences.",
    version: 1,
    body: `Record decisions as ADRs: context (what forces a decision), the decision itself, alternatives considered and why they lost, consequences (good and bad). One decision per record. Write for a reader who was not in the room.`,
  },
  {
    id: "verify-and-stop",
    description: "Verify the result, then stop; no speculative extras.",
    version: 1,
    body: `Done means verified: run the test, read the written file, or cite the evidence that the task's acceptance criterion holds. Then stop. Do not refactor adjacent code, add unrequested features, or keep polishing.`,
  },
  {
    id: "tdd",
    description: "Failing test first, minimal fix, then verify.",
    version: 1,
    body: `Write the failing test that shows the behaviour, then make it pass with the smallest change, then run the relevant tests. New code gets tests for positive and negative cases in the same change. No test, no claim of done.`,
  },
  {
    id: "surgical-patch",
    description: "Minimal diffs anchored to surrounding code.",
    version: 1,
    body: `Edit surgically: the smallest diff that achieves the change, anchored to surrounding context. No drive-by reformatting, no renaming for taste, no rewriting what works. Match the file's existing style.`,
  },
  {
    id: "code-review",
    description: "One finding per line: location, problem, fix.",
    version: 1,
    body: `Review as findings, not narrative: one line each — location, problem, suggested fix. Order by severity. Judge correctness, safety and fit with conventions; do not restyle. If clean, say so plainly.`,
  },
  {
    id: "security-review",
    description: "Spot injection, secret, and trust-boundary issues.",
    version: 1,
    body: `Check the trust boundaries: input validation, path escapes, secret handling, injection into commands or queries, and anything crossing a permission boundary. Report concrete exploits, not theoretical hygiene.`,
  },
  {
    id: "code-health",
    description: "Score code health (0-10) and list maintainability issues for files, a folder, lines, a function or a code block.",
    version: 4,
    body: `Score existing code health (not diff correctness). Approximates CodeScene Code Health; a heuristic, say so once.
Scope: file(s) via ReadFile; folder via FindFiles (max 20, skip node_modules/dist/generated; state skipped); lines via ReadFile start_line/end_line; function via Search+ReadFile; code block as given. State scope. For listed files, score every listed file (max-20 only for folders you resolve).
Measure first: call CodeMetrics on in-scope files; cite its numbers for complexity, size, nesting, suppressions (lexical approximation — confirm with ReadFile if suspect); still read for cohesion, duplication, dead code. Treat checked-in minified bundles as opaque (flag once; exclude from hotspots). Scores are your judgement.
Mode: "score" if score only; else "issues" (score + findings).
Scoring: start at 10.0; deduct per finding (high -2.0, med -1.0, low -0.3; max -4.0/category); clamp 1.0-10.0. Bands: Green >=9.5, Yellow 7.0-9.4, Red <7.0. Folder: LOC-weighted mean, worst file, Red count. Lines/function/block: "unit score, not file health". Cap overall band at Yellow (<=9.4) if any gate fails or a verified high defect is open.
Smells (exact path:line): complexity (>10 med, >15 high branches), large functions (>60/>120 lines) or files (>500/>1000), nesting (4/>=5), low cohesion, duplication, closure mutable state (>4/>7 vars), dead code, suppressions/skipped tests, cross-package coupling, leaks (unremoved listeners, unawaited kills, delete-before-backup), security (weak nonces, JS/shell interpolation, non-atomic secret/config rewrites, swallowed parse/security errors). Run Search repo-wide before claiming a cross-file mismatch or dead symbol; ignore standard idioms and test fixtures.
Project checks task ('Project checks'): do not score files. Detect all gates from build/CI/docs (package.json, Makefile, build.gradle(.kts), pom.xml, pyproject.toml, Cargo.toml, go.mod, *.sln): typecheck, lint/structural gates, test/coverage (prefer coverage), secondary-language tests. Run each once via RunTerminal; never skip on an assumed constraint. Scan tests/configs for skipped tests and coverage exclusions. Report files [], findings [], notChecked [] and checks [{name, command, status, detail}] in JSON; status: pass, fail, not run, denied, unavailable, timeout (never infer unavailable from policy denial). RunTerminal only inside a Project checks task; never install deps or modify files.
Output: "Scope · Mode · Checked · Not checked"; "<unit> — <n>/10 (<band>)"; issues "path:line | smell | high/med/low | refactor" (most severe first, name refactoring). Judge only opened code. Do not edit files. If healthy, say so.
When asked for a health report, follow the required JSON contract supplied in the task. Mark verified only after checking behavior yourself; else unverified. Cover every declared file or path:start-end scope.`,
  },
  {
    id: "project-health",
    description: "Whole-project code-health report via parallel auditors.",
    version: 4,
    body: `For a project or folder health check:
1. Call health_batches for the scope (batches of <=8 files and <=3000 lines; page with from=N until end of batches; never pack or script batches yourself).
2. Delegate each batch to the auditor (the role carrying the code-health skill) in parallel with report "health", a task naming every file, and scope entries for every file or file:start-end assigned.
3. Delegate one 'Project checks' task to tester with report "health" to discover and run all project quality gates once (typecheck, lint/structural gates, test/coverage preferring coverage, and any secondary-language test/coverage suite) and scan test files/configs for skipped tests and coverage exclusions; never skip a gate on an assumed constraint without running it.
4. After every delegated task finishes, call health_report (even when tasks fail, and again if tasks are still running).
5. Before presenting the final report: verify every headline, bug, high-severity, or cross-module claim yourself with Search and ReadFile (drop false positives and standard idioms); if a prior health report exists, compare against it and report fixed, still-open, and regressed items; cap the overall band at Yellow (<=9.4) if any project gate failed or a verified high-severity defect is open, and list any unrun gate explicitly.
Give the user the verified summary, gate results, coverage status, regression scan (when prior reports exist), and the report path. Do not score files yourself, do not use rejected worker output as findings, and do not promote unverified worker claims to verified findings.`,
  },
  {
    id: "docs-writing",
    description: "Concise docs: commands, terms, paths.",
    version: 1,
    body: `Write docs that answer the reader's next question: exact commands, real file paths, concrete terms. Short sections, no throat-clearing, no marketing voice. Keep excerpts minimal.`,
  },
  {
    id: "brief-style",
    description: "Terse output: result, reason, next step.",
    version: 1,
    body: `Be brief. State result, reason, next step. No preamble, no restating the request, no unrequested alternatives.`,
  },
  {
    id: "image-describe",
    description: "Describe images for text-only consumers.",
    version: 1,
    body: `Describe the image precisely enough that a text-only role can act on it: layout, text content, colors where they carry meaning, and the elements that matter for the task. Omit decoration.`,
  },
  {
    id: "image-generate",
    description: "Generate images via the image API or diagram-as-code fallback.",
    version: 1,
    body: `Generate the requested image with the image tool. Specify subject, style, and constraints concretely in the prompt. Save output under the assets path. If the channel cannot generate images, produce the equivalent as Mermaid or SVG.`,
  },
  {
    id: "diagram-as-code",
    description: "Mermaid/SVG diagrams when image generation is unavailable.",
    version: 1,
    body: `Produce the diagram as code: Mermaid for structure and flows, SVG for precise graphics. Keep diagrams legible — few nodes, clear labels, one idea per diagram.`,
  },
];
