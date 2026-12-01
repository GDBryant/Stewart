# Password policy false positives investigation, 2026-12-01

Source: `~/.config/JetBrains/PyCharm2026.3/stewart/debug_logs/96d231dc/2026-11-30.log` (140 MB) and `2026-12-01.log` (8 MB), project Stewart, plus a scan of the repo itself with the compiled rule (`modules/business-policy/dist/rules/passwords.js`). Scripts were throwaway and are not kept.

## Question

The `passwords` business-policy rule (`modules/business-policy/src/rules/passwords.ts`) was suspected of hitting many false positives. Confirmed: it does.

## What the logs can and cannot show

The policy never logs matched text by design (`Rule.scan` returns kind labels only; `describeViolation` carries rule + position). Available evidence:

- **`policy.notice` events**: exactly **1** across both days — `2026-12-01T06:47:56`, channel `nvidia`, rule `passwords`, action `withheld`, `where: tool`, msgIndex 7, run-1 / task-100 (interrogator role).
- **Rendered `[output withheld by business policy: passwords]` markers**: 24 on 11-30, 16 on 12-01. These overcount incidents because a withheld message is re-logged with every subsequent request that re-sends the transcript (`freshWithheld` emits the notice only once per message object).
- Most grep hits for "passwords" in the raw log are noise: model reasoning text, and auditor transcripts quoting `passwords.ts` source or the marker template itself.

## Decisive evidence: scanning the repo with the real rule

The agents in the logged run were reading Stewart's own source. Running the compiled `passwords.scan()` over the repo (excluding `node_modules`/`dist`/`build`/`.git`): **86 files trip the rule**.

| Category | Files |
|---|---|
| TypeScript/Kotlin source | 29 |
| Tests and fixtures | 24 |
| Docs | 7 |
| Build output / sandbox copies | 7 |
| env/config (`.env`, `channels.yaml`) | 5 |
| Other | 14 |

Test/fixture hits are technically-correct matches (fixture secrets like `ghp_…`, JWTs) but noise in practice. The env/config hits are the only plausible true positives and were not inspected. Other categories also contain confirmed false positives; the scan did not classify every hit.

## Examples of effective hits (all false positives)

"Effective" = survives the placeholder / prose / code-ref guards in `passwords.ts`, i.e. it is what actually causes the hit:

| File | Line | Matched text | What it really is |
|---|---|---|---|
| `modules/session/src/taskRun.ts` | 145–146 | `passed: ran.passed` | test-result boolean — `pass` + `\w*` matches the word **passed** |
| `modules/engines/src/nativeLoop.ts` | 15 | `tokens: out.inTokens` | token usage counter, not a credential |
| `modules/config/src/schema.ts` | 52 | `passwords: o?.passwords` | optional-chain config merge |
| `modules/channels/src/service.ts` | 45 | `secret = await` | captured value is the keyword `await` |
| `modules/context/src/mentions.ts` | 21, 53 | `token: string)` | TypeScript type annotation |
| `modules/models/src/profile.ts` | 26 | ``tokens: `numCtx` `` | template-string label |
| `packages/core/src/core.ts` | 134 | `secrets = await` | awaiting a secret store lookup |
| `docs/ai_docs/EVALS.md` | 11 | ``Secrets: `STEWART_SECRET_<REF>` `` | docs naming an env var, no value |

## Root causes in `passwords.ts`

1. **Key regex over-matches.** `pass(?:word|wd|phrase)?` followed by `\w*` means `passed`, `passing`, `passage` all count as credential keys. The `(?<![A-Za-z0-9])` lookbehind guards only the front of the key.
2. **Prose guard too narrow.** It exempts only `:` + unquoted single all-letter word. So `tokens: out.inTokens` (dotted identifier), ``tokens: `numCtx` `` (backticks) and anything with `=` sail through.
3. **`CODE_REF` barely covers code.** It rejects values containing `(` or starting with `process.env`/`this.`/`config.` etc., but not optional chains (`o?.x`), member access (`ran.passed`), keywords (`await`), index access (`m[1]`), backticks, or type annotations (`string)`).
4. **Net effect**: the rule is calibrated for env/config files but scans arbitrary source code, where `token`/`secret`/`passed`/`passwords` are everyday identifiers. Source-read-heavy roles (auditors, interrogator) are hit constantly.

## Consequences observed

- The 11-30 health-audit log shows auditors reporting withheld files as unreadable and returning missing-citation or unverified findings. The exact file behind the 12-01 notice was not reconstructed; the marker counts are not unique incidents.
- The earlier log review counted 29 `[message withheld by business policy: …]` occurrences on 11-30, not 29 confirmed unique redactions. The code does have a destructive path: `redactBlocked` overwrites matching user/assistant transcript messages and clears affected assistant tool arguments before history is saved. Native tool-result withholding only changes the outgoing copy.

## Follow-up verification

- Replayed all eight examples above against the current TypeScript rule using Node 22: all returned `secret assignment`. Three synthetic assignments were missed: an unquoted alphabetic YAML password (`password: wintergarden`), a short password (`password=abc`), and a quoted value that starts with a short word (`password="my synthetic credential"`). The blanket prose test, four-character minimum, and whitespace-terminated value capture explain these misses. A split assignment did match; scanning lines independently would lose that coverage.
- `nativeToolExec.ts` calls the repeat-read guard and caps raw output before channel screening. `readGuard.ts` can include a clipped first-line preview. A partial credential can therefore reach the scanner without the evidence that would have identified it. `ReadFile` also slices the requested range before returning it, so a range wholly inside a multiline secret can omit its delimiters. These are code-path risks, not observed disclosures.
- `compact.ts` screens the summary input but archives the original messages; `claudePolicy.ts` screens Stewart's outgoing CLI prompt and unseen recap, not CLI-owned reads. `mcp.ts` returns Stewart-hosted tool results directly to Claude CLI without the outbound content check. These are distinct boundaries to cover, not additional incidents established by the logs.
- The five env/config hits remain unreviewed. No live values were needed to verify the follow-up examples.

Proposed fix and test plan: [Secret policy refactor](../SECRET_POLICY_REFACTOR_PLAN.md).
