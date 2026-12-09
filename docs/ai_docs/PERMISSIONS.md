# Permissions

Per-project approval bypass for tools that ask before acting. See `docs/archived_v1/BYPASS_MODE_PLAN.md` for the build plan.

## Bypass mode

The chat bar (next to **New chat** and **History**) has a toggle labelled **Bypass is OFF** / **Bypass is ON** (red when on). When on, every tool call that would prompt is auto-approved:

- Core: `Permissions.setBypass(on)` (`modules/permissions/src/permissions.ts`); `decide()` returns `allow` before any grant check and records no grants. Covers lead, child (`delegate`) and task runs — all go through `permissions.gate` — and both engines (Claude Code `can_use_tool` and MCP host tools route through the same gate).
- Role policy still applies: `policyApprove` runs before the gate, so a read-only role still cannot write. Bypass skips prompts, not role limits.
- RPC `permissions.bypass {projectId, on?}` → `{on}` (omit `on` to query). Webview posts `permissions.bypass`, hosts reply `permissions.bypass.result`; the webview queries the state on ready.
- Turning it on also approves (`once`) any approval cards already waiting.
- Scope: per project, in memory in the core. Not persisted; it resets to OFF when the core (VS Code extension host / JetBrains sidecar) restarts.

## Categories

- `EDITS` — `WriteFile`, `EditFile` (previews `ToolPreview.FileChange`)
- `COMMANDS` — `RunTerminal` (previews `ToolPreview.Command`)
- `EXTERNAL_CITES` — verification-time approval for citations resolved outside the tracked project tree (`node_modules` or configured `readRoots`); the prompt names the resolved absolute path and the cited token
- `OTHER` — future approval tools that declare `ToolPreview.Other`; a null or unknown preview is never bypassed

## External writes (D21)

Some tools mark their preview with `external: { group }` (currently the Atlassian writes `jira_comment` / `jira_transition` / `confluence_write_page` / `jira_create_issue` / `jira_edit_description` / `jira_edit_summary`, group `ATLASSIAN`) to say "this writes to a system outside the workspace." For these previews:

- **Bypass does not cover them.** `decide` skips the bypass shortcut and always prompts. Ticket text is untrusted input, so an auto-approve would be a write + exfiltration path.
- **The per-call category is per-object** (`ATLASSIAN:<KEY>` for Jira, `ATLASSIAN:PAGE:<id>` for Confluence pages, like `MCP:<server>`): a "this chat" grant covers one object only; another issue or page still prompts. `jira_create_issue` has no key before the write, so it uses the bare `ATLASSIAN` category — a chat grant for one issue does not cover creating a new one.
- **"Always" is conversation-scoped, not project-scoped.** It records a grant on the `external.group` in a per-session grant set (memory only, dropped when the session is cleared) — so it covers every Atlassian write for the rest of *that* conversation, and never leaks into `Permissions.session` or another conversation. In child/task gates (no conversation set) "Always" degrades to a run grant so it cannot outlive the run.
- Non-external previews are unchanged (bypass and project "Always" still apply).
- `jira_move_status` (ASD-5) is **not** in this list: it is a read + a user question (`PromptTopic 'jira_status'`), with no external write and no approval gate — it only returns the transitionId that the user then approves through the gated `jira_transition`.

## Effective rule

A tool call is auto-approved when any of these holds:

1. Its category is ticked in the project settings or granted "for this chat".
2. For `RunTerminal` only: the command splits cleanly (below) and every resulting program is granted, either always-in-project or for this chat.

Anything else prompts. Any error inside the permission check prompts instead of approving (fail closed).

## Grant granularity

A program grant covers **every** invocation of that program: any arguments, any `cwd` inside the project roots. Granting `git` also allows `git push --force`, `git clean -fdx` and malicious aliases. This is a deliberate scope choice, not a bug; there is no argument-scoped grant.

## Sub-command matching

`ShellScanner` (`modules/permissions/src/shell.ts`) splits the command on `;`, `&&`, `||`, `|`, `&` and newlines outside quotes, then takes each segment's program token (on Windows `cmd /c`, splitting on `&` and `|`, case-insensitive, `.exe` ignored).

Not split into commands: `2>&1`, `>/dev/null`, `&>`, `|&` and quoted operators. Safe leading `VAR=value` assignments are stripped.

The command is unparseable (always prompts) when it contains:

- command/process substitution (`$()`, backticks, `<( )`; also inside double quotes — single quotes and `\$(` are literal; `$VAR` inside double quotes stays parseable), file redirections (`> out`), heredocs
- dangerous assignments (`PATH`, `LD_PRELOAD`, `IFS`, `BASH_ENV`, `ENV`, `CDPATH`, `SHELLOPTS`, `GLOBIGNORE`, `PYTHONPATH`, `NODE_OPTIONS`, `PERL5OPT`, ...)
- shells, interpreters, launchers and builtins that could re-enter the shell (`sh -c` variants, `python -c`, `xargs`, `find -exec`, `sudo`, `env`, `command`, `timeout`, `awk`, `sed`, `source`, `cd`, `export`, ...)
- grouping `()`, `{}`, negation `!`, comment-only or empty input, unbalanced quotes, a trailing `\`
- on Windows: `^`, `%VAR%`, `call`, `start`, `for`, `set`, `setx`, `()` grouping

## Scopes

- **Just once** — approve this call only.
- **Allow for this chat** — stored in `SessionGrants` (memory only); cleared with the conversation and never persisted.
- **Always allow in this project** — persisted in `ProjectPermissions` (app-level `stewart-permissions.xml`, `SettingsCategory.SYSTEM`, excluded from Settings Sync).

The command dialog offers two scopes: "These programs" (the ungranted programs of the parsed command; disabled when unparseable) and "All shell commands" (the `COMMANDS` category). File and generic dialogs grant their category (`EDITS` / `OTHER`).

## Revoke paths

- v2: the chat-bar **Bypass** toggle (off); chat grants clear with the run, session grants with the core.
- v1 (archived Kotlin plugin, kept for reference): Bypass popup, project settings page and `/permissions` commands.

## Migration

On first permissions read after upgrade, a single app-wide flag runs once: if the legacy `autoApproveEdits` was true, `EDITS` is ticked for the projects open at that moment. Nothing is seeded for projects opened later or moved (a new `locationHash` never re-seeds). The legacy field is never written again.

## Audit

Every auto-approved call writes a `DebugLogSink` record (`auto-approve`, tool name, category, detail) when debug logging is enabled, (v1; the v2 Bypass toggle shows no count).

## Storage

Application-level `stewart-permissions.xml` maps `project.locationHash` → path, ticks, programs. It lives in the IDE config dir but is `SettingsCategory.SYSTEM`, so Settings Sync and export skip it — a location hash is meaningless on another machine.

Legacy: on first load an old AIJB `aijb-permissions.xml` is migrated once into `stewart-permissions.xml` (old file kept); see `docs/archived_v1/RENAME_PLAN.md`.

## Role `writePaths` globs
A role with a non-empty `writePaths` may write only matching project-relative paths (`tools/policy.ts` → kernel `matchGlob`). Syntax: `*`/`?` stay within a segment, `**` crosses directories, `**/` also matches zero directories (`**/*.md` covers a root `README.md`), `[abc]`/`[!abc]`/`[^abc]` classes (never match `/`), `{a,b}` alternation (alternatives are globs; no nesting). `[` and `{` are operators, not literals — match a literal bracket with a one-member class: `app/[[]slug[]]/**` matches `app/[slug]/…` only. Write paths are normalised (`posix.normalize`, backslashes to slashes) before matching, so `..` segments cannot escape a `writePaths` fence; absolute paths inside the workspace are resolved to workspace-relative before the fence. `other` previews that carry a `path` are policy-checked and audited by that path. A malformed pattern matches nothing (fail closed) and `validateRoles` reports it as a config error. User-authored roles are not migrated.

## Scratch auto-approval

- `WriteFile` and `EditFile` strictly inside the current run's registered scratch task dir (`.stewart/scratch/<runId>/task-<m>-<t>/`) are auto-approved. Registration lasts from split start until the task finishes.
- Everything else, including `final_file`, uses normal approval. Bypass and grants apply as usual.
- Code: `ScratchApprovalGate` in `agents/Scratch.kt`. See `docs/archived_v2/FAULT_RECOVERY.md`.

## Business policy (outbound content)

Separate from the action rules above: it decides whether *text* may be sent to a channel, not whether a tool may run. Rules `passwords` and `privacy` are set globally in Settings → settings → Security and may be overridden per channel (Inherit / On / Off); "Apply to all channels" clears the overrides. Blocked user/system/assistant content fails the run with `business_policy:` evidence and nothing is sent; a tool result with a match is withheld from the request and the run continues; Claude CLI channels ask Continue/Stop first because the CLI reads files itself. Details: `docs/ai_docs/ARCHITECTURE_NOW.md` §3h, `docs/archived_v3/BUSINESS_POLICY_PLAN_2026-11-20.md`.
