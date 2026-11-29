# Jira integration — investigation plan

Give Stewart read (later: limited write) access to Jira so the model can pull tickets,
add comments, transition issues, etc. Two integration strategies are under
consideration:

- **Option A — Native capability with browser SSO**: Stewart implements the Jira
  REST API itself. Auth via a standard OAuth 2.0 / PKCE browser flow; tokens are
  stored in the IDE's secret store.
- **Option B — Delegate to the JetBrains built-in Jira plugin**: depend on
  `com.intellij.modules.jira` (the Jira plugin ships bundled with IntelliJ),
  call its services from our Kotlin host, and surface Jira operations to the
  model through Stewart's `HostPort`.

Status: investigation, not built. No Jira code exists in the repo today
(`grep -ri jira` → no matches).

## Why both options are plausible

- Option A fits Stewart's existing architecture (a "tools" module + a browser
  opener in each host) and works identically in VS Code and JetBrains.
- Option B reuses Jira auth (and caching, issue picker, navigation) that JetBrains
  already maintains. Zero OAuth work, zero token storage. But it is JetBrains-only
  and couples us to a non-public API surface.

## Current state (verified in this repo)

- **Tool system** — `modules/tools` registers tools with a spec, `requiresApproval`,
  and an `ApprovalCategory` (e.g. `"MCP:<server>"`, `TRACKER`, `GIT` —
  `TRACKER` is already anticipated as a category in
  `modules/tools/src/types.ts`). Gated tools surface a `ToolPreview`
  (`file` / `command` / `other`) to the webview for approve/deny
  (`modules/permissions/src/preview.ts`). `ToolRegistry.registerProvider({ id,
  tools })` is the open-ended extension point; provider-owned tools are wrapped
  with the provider's category (`modules/tools/test/edgeCases.test.ts`).
- **Host boundary** — `packages/core` `HostPort` (see `packages/core/dist/ports.d.ts`)
  is the *only* host-specific surface core may touch: `secrets` (get/set/delete
  by ref), files, proc, diff, diag, editor, workspace, log. VS Code implements
  it with the `vscode` API (`hosts/vscode/src/host.ts`); JetBrains implements it
  over stdio JSON-RPC to the Kotlin plugin
  (`hosts/jetbrains/.../host/HostRequestHandler.kt`).
- **Secrets** — JetBrains stores them in `PasswordSafe`
  (`hosts/jetbrains/.../host/SecretStore.kt`, `CredentialAttributes`
  `generateServiceName("Stewart", ref)`). VS Code uses `SecretStorage`. Core
  caches secret values in memory for the session and persists through the host
  (`packages/core/src/handlers/util.ts` — "key applied for this session but
  could not be saved to the IDE secret store" on failure). So an OAuth token pair
  fits the existing secret model without a new port.
- **Browser opener** — no `openExternal`-style primitive exists on `HostPort`
  today. VS Code has `vscode.env.openExternal`; JetBrains has
  `BrowserUtil.browse`. Either is a trivial one-method port addition
  (`browser: { open(url) }`).
- **JetBrains plugin** — `hosts/jetbrains/src/main/resources/META-INF/plugin.xml`
  depends on `com.intellij.modules.platform`, `com.intellij.modules.lang`,
  `com.intellij.modules.jcef`. **It does not currently depend on
  `com.intellij.modules.jira`.**
- **Channels** — irrelevant to this feature (Jira is a tool, not a model channel).
- **Docs gate** — `pnpm check:docs` enforces the module table in
  `docs/ai_docs/ARCHITECTURE_NOW.md`; any new module or host-port change must
  update that file in the same commit.

## Option A — Native capability (SSO via browser)

### Auth shape

Jira Cloud supports two first-party auth paths; self-hosted/DC supports a third:

1. **Atlassian OAuth 2.0 (PKCE)** — the official path for third-party apps
   (developer.atlassian.com → Create app → OAuth 2.0 scopes, e.g.
   `read:jira-work:offline`, `write:jira-work:offline`, `read:jira-user`). PKCE
   flow:
   1. Core generates `code_verifier` + `code_challenge`, builds an `authorize`
      URL with a **localhost loopback redirect**
      (`http://127.0.0.1:<port>/callback`).
   2. Host opens the URL in the default browser (`vscode.env.openExternal` /
      `BrowserUtil.browse`).
   3. A one-shot local HTTP listener (in the sidecar — Node `http` server bound
      to 127.0.0.1 on an ephemeral port, 5-min timeout) receives the `code`.
      Loopback works in both hosts; no custom URL scheme, no JCEF round-trip.
   4. Core exchanges `code` + `verifier` for `access_token` + `refresh_token`;
      stores both in the host secret store under refs like
      `jira:cloud:acme:accessToken` / `...:refreshToken` (per-site keying).
   5. `access_token` expiry: silently refresh via the token endpoint (offline
      access); on refresh failure, re-run the browser flow.
2. **Atlassian Personal Access Token** — user-created in the Atlassian account
   console. No browser flow at all: the user pastes the token into a settings
   prompt (existing "secret" prompt pattern from the channel setup wizard),
   stored in the secret store. **Recommended v1 shortcut**: ~90% of the user
   value with ~10% of the code, and doubles as the fallback when the browser
   flow can't complete (headless, no display).
3. **Jira DC / Server** — modern DC supports PATs (`Authorization: Bearer`).
   OAuth for older Server requires a registered OAuth consumer (client
   credentials) — not SSO-friendly; treat DC/Server as PAT-only in v1.

### Tool surface

New `modules/jira/` (created with `scripts/new-module.mjs jira`):

- `jira.search` — JQL query → issues (title, key, status, assignee, URL).
- `jira.get` — issue key → detail + recent comments.
- `jira.comments` — read comment history.
- v2 (gated, approval category `TRACKER`): `jira.comment`, `jira.transition`,
  `jira.assign`.
- Provider registered via `ToolRegistry.registerProvider`; write tools get
  `requiresApproval: true` with `preview: { kind: "other", category: "TRACKER" }`
  so the webview approval card already knows how to render them.
- Site config (baseUrl + token ref) in `modules/config`; token resolved lazily
  from the secret store at call time.

### Host wiring

- Add `HostPort.browser: { open(url: string): Promise<void> }` — one-line
  implementation per host.
- Loopback token listener lives in the sidecar (Node), not the Kotlin/VS Code
  host — no new host code needed for Option A beyond `browser.open`.

### Effort estimate

- v1 (PAT + Cloud API, reads only): ~6–9 files — client/auth/tools + tests,
  config schema fields, `core.ts` registration, docs. ≈ 2–3 focused days.
- Full OAuth PKCE flow + refresh + loopback listener: ≈ +2 days.

## Option B — JetBrains Jira plugin as the backend

### Feasibility (must verify in Phase 1)

- `com.intellij.modules.jira` is a **bundled** platform module — the plugin can
  declare `<depends config-file="...">com.intellij.modules.jira</depends>` as an
  *optional* depends so Stewart still loads where Jira is disabled. Same
  mechanism as other platform modules.
- **The Jira plugin's API is not a public/stable API.** What it exposes:
  - Services like `JiraConnectorFactory`, `JiraIntegrationSettings`,
    `JiraServerConfiguration`, and the Jira tool-window/navigator components —
    most marked `@ApiStatus.Internal`.
  - The credential/token itself is **not** exposed through a documented API.
    Raw REST access with the plugin's session would mean reaching into internal
    HTTP clients — fragile.
  - **Likely shape**: we can (a) read configured Jira servers/projects from
    settings services, (b) read *already-cached* issues from the navigator's
    local cache, (c) ask the navigator to open an issue in the UI. We probably
    **cannot** reliably do arbitrary REST reads (JQL search, fetch an unseen
    issue). This is the central risk of Option B.
- **VS Code has no equivalent** — Option B is JetBrains-only by construction.
  VS Code users would need Option A (or a PAT) regardless.

### Tool surface

- `HostPort.jira` (new optional port; VS Code returns `unsupported`):
  `servers()`, `search(jql)`, `get(issueKey)`, `openInNavigator(issueKey)`.
- Kotlin side: `HostRequestHandler` gains `jira.*` methods calling the Jira
  plugin services on the EDT. Tools in `modules/jira` call the port; when it is
  absent, the corresponding tool registrations are skipped (clean degradation).
- Auth UX: user configures Jira in JetBrains' own Jira settings (SSO there is
  already handled — SAML/OIDC via the IDE's webview); Stewart inherits whatever
  the user is logged into. Zero token handling on our side.

### Effort estimate

- ~8–12 files: plugin.xml optional depends, a Kotlin wrapper service,
  `HostRequestHandler` cases, `HostPort.jira` port + VS Code stub,
  `modules/jira` tool provider, Kotlin + TS tests.
- **But** the dominant cost is unknown: if the plugin API can't answer
  "search this JQL" or "read this issue I haven't opened", Option B collapses
  to a "jump to issue in Jira panel" convenience feature, not a real
  integration. Gate the whole option behind the Phase 1 spike.

## Comparison

| Dimension | A — Native + browser SSO | B — JetBrains Jira plugin |
|---|---|---|
| **Works in VS Code** | ✅ Identical | ❌ JetBrains only |
| **Auth effort** | High (OAuth PKCE + loopback + refresh) — or **low** (PAT in v1) | Zero (reuse IDE Jira login) |
| **Token storage** | Reuse `HostPort.secrets` (PasswordSafe / SecretStorage) — already fits | None on our side |
| **API coverage** | Full REST API: any JQL, any issue, comments, transitions | Unknown — plugin API is internal; likely cached-reads + open-in-UI only |
| **Jira DC / Server** | PAT works (modern DC); older Server PAT-only | Works if the bundled plugin supports it (it does) |
| **Versioning risk** | Atlassian REST API is public and stable | High — plugin internals change between IDE releases; no support contract |
| **Security surface** | We handle tokens: scope minimization, loopback-only listener, refresh rotation — more code to review | Tokens never touch us; smaller surface. But we inherit whatever the plugin caches |
| **First-use UX** | Wizard step: pick site → browser popup → done (OAuth) or paste token (PAT); consistent across hosts | "Open IntelliJ Jira settings and log in" — relies on the user knowing where that is; not offerable in VS Code |
| **Offline / headless** | PAT works fully headless; OAuth needs a browser once | Works (plugin is local) |
| **Feature parity** | We pick the surface (search/get/comment/transition) | Limited to whatever the plugin's services expose |
| **Maintenance** | One implementation, shared by both hosts | Kotlin-only; must re-verify on every supported IDE line (`docs/ai_docs/COMPATIBILITY.md`) |
| **New dependency** | None (Node `http` for loopback) | Optional `<depends>` on `com.intellij.modules.jira` |
| **Estimated cost (v1, reads-only)** | ~2–3 days (PAT) / +2 days (OAuth) | ~3–5 days + unresolved feasibility risk |

### Pros / cons, summarized

**Option A**
- Pros: cross-host; full API; reuses existing `HostPort.secrets` and approval
  categories (`TRACKER` already anticipated); PAT path is cheap and
  headless-safe; no third-party API drift; we own the UX.
- Cons: we own the OAuth token lifecycle (PKCE, refresh, revocation,
  multi-site keying); more new code to review; browser popup on first run;
  Jira Server (non-DC) OAuth is awkward → PAT-only there.

**Option B**
- Pros: zero auth code; user's existing IDE Jira session (incl. SAML SSO) is
  inherited; no tokens in our storage; can "open in Jira navigator" for nice UX.
- Cons: JetBrains only — VS Code still needs Option A or PAT; depends on
  undocumented plugin internals with no stability guarantee; capability ceiling
  likely low (cached reads + navigation, not arbitrary JQL); every supported
  IDE version in the compatibility matrix must be re-tested; a plugin update
  can silently break us with no release note.

### Hybrid (recommended direction)

Build **Option A as the spine** — it is the only path that serves both hosts and
can grow to write operations. Ship in this order:

1. **A-PAT first** (v1): PAT/Cloud read tools (`jira.search`, `jira.get`,
   `jira.comments`). ~2–3 days.
2. **A-OAuth second** (v2): PKCE browser flow + refresh for Cloud; PAT remains
   the documented fallback and the DC path.
3. **B as a thin convenience** (optional, later): if the Phase 1 spike shows
   the Jira plugin API can do more than open-in-navigator, add `HostPort.jira`
   *only* for what it uniquely does well (open issue in the IDE's Jira panel).
   Do **not** route reads through it.

## Investigation plan (ordered, each with exit criteria)

### Phase 0 — Scope and threat model (0.5 day)

- Confirm with the user: Cloud or DC or both? Reads-only v1, or do we need
  comment/transition on day one? Is VS Code parity required, or is
  JetBrains-first acceptable (this is the single question that most changes the
  answer)?
- Deliverable: 5-line scoping note appended here.

### Phase 1 — Option B feasibility spike (1–2 days, **parallel with Phase 2**)

Goal: answer "what can we actually call?" before anything more is written.

1. Scratch branch: add optional `<depends>com.intellij.modules.jira</depends>`
   to `hosts/jetbrains/src/main/resources/META-INF/plugin.xml`.
2. Throwaway `JiraProbe.kt` action that, on a logged-in IDE:
   - enumerates configured Jira servers (settings services),
   - attempts a **live** read of one issue key via any service that exposes
     issue fetching (not just the navigator cache),
   - attempts a JQL search,
   - logs the exact class/method names and whether they are
     `@ApiStatus.Internal`.
3. Repeat on the two oldest IDE lines in `docs/ai_docs/COMPATIBILITY.md`.
4. Deliverable: spike report — table of `{capability, API used, public-ness,
   works-on-oldest-IDE}`. Exit criteria: we can say, with evidence, which of
   {list servers, read cached issue, read arbitrary issue, JQL search, open in
   navigator} are viable. If "read arbitrary issue" + "JQL search" are both
   ❌, Option B is demoted to open-in-navigator-only.

### Phase 2 — Option A PAT build (2–3 days; independent of Phase 1)

1. `modules/config`: per-workspace `jira` config block `{ baseUrl, patRef }`.
2. `modules/jira/`:
   - `client.ts` — thin REST wrapper over the existing `Fetcher`:
     `search(jql)`, `get(key)`, `comments(key)`; 401 → auth error, 403 → scope
     hint, rate-limit via `Retry-After` (same pattern as `ChannelError.retryAfterMs`).
   - `auth.ts` — resolve PAT from `ctx.host.secrets.get(patRef)`;
     `jira.connect` / `jira.disconnect` / `jira.test` host requests reusing the
     existing secret prompt flow.
   - `tools.ts` — `ToolProvider` with the three read tools; `category:
     "TRACKER"`. Reads default to non-gated (read-only, like `GetProblems`);
     revisit if ticket text can contain PII we don't want auto-loaded.
3. `packages/core/src/core.ts`: register the provider; gate on configured site.
   No `HostPort` change needed for PAT.
4. Tests: `modules/jira/test/*.test.ts` with a fake Fetcher (positive +
   negative, ≥90% line / ≥80% branch per repo rules) — 401, 403, 429,
   malformed JQL, empty result, oversized page.
5. Docs: new row in `docs/ai_docs/ARCHITECTURE_NOW.md` module table
   (`check:docs`), a short `docs/ai_docs/JIRA.md`, `PROGRESS.md` entry.
6. Exit criteria: in a real Cloud site with a PAT, a chat turn runs
   `jira.search` on a live JQL and renders results; identical code path in
   VS Code and JetBrains.

### Phase 3 — Option A OAuth PKCE (2 days, after Phase 2)

1. `HostPort.browser: { open(url) }` — implement in `hosts/vscode/src/host.ts`
   (`vscode.env.openExternal`) and the JetBrains `HostRequestHandler`
   (`BrowserUtil.browse`).
2. `modules/jira/src/oauth.ts`: PKCE generation, authorize-URL builder,
   token exchange, refresh. Loopback listener in the **sidecar**
   (`packages/sidecar`) — one-shot 127.0.0.1 HTTP server, ephemeral port,
   5-minute self-kill, single-use. Never listens on 0.0.0.0.
3. Secret refs: `jira:<host>:accessToken`, `jira:<host>:refreshToken`
   (expiry kept in memory).
4. Wizard integration: "Connect Jira" step offering "Browser sign-in" and
   "Paste token" (the latter = Phase 2 path).
5. Tests: unit tests with fake timers for expiry/refresh; integration test
   against a mock token endpoint.
6. Exit criteria: full Cloud OAuth round-trip in both hosts; refresh happens
   silently in tests; killing the IDE mid-flow leaves no dangling listener.

### Phase 4 — Write operations (later, gated)

- `jira.comment`, `jira.transition`, `jira.assign` — `requiresApproval: true`,
  `category: "TRACKER"`, rich preview (issue key + proposed change).
- Requires `write:jira-work` OAuth scope or a write-permission PAT.

### Phase 5 (optional) — Option B convenience, only if Phase 1 clears the bar

- `HostPort.jira` (optional port; VS Code returns `unsupported`):
  `openInNavigator(issueKey)` and, if Phase 1 proved it, cached `read(key)`.
  Tool: `jira.open` — "open this issue in the IDE's Jira panel".
- Re-test on each IDE line added to `docs/ai_docs/COMPATIBILITY.md`.

## Risks and mitigations

- **Jira plugin API drift (B)** — soft depends, runtime feature detection,
  compatibility-matrix CI job; any internal-API usage is explicit tech debt
  with a review note.
- **OAuth loopback on corporate networks (A)** — PAT fallback is the escape
  hatch; document it in the wizard.
- **Token leak (A)** — tokens only in `HostPort.secrets` (PasswordSafe /
  SecretStorage); redacted in debug logs per `docs/ai_docs/DEBUG_LOGGING.md`;
  loopback binds 127.0.0.1 only, single-use, short TTL.
- **PII in tool results (A)** — `jira.search` returns title + key + status by
  default; full description/comment text behind a `verbose` opt-in arg.
- **Scope creep (both)** — v1 is reads-only. Write ops are Phase 4, only after
  reads prove out in real use.

## Decision rule

After Phase 1 + Phase 2 land:

- Phase 1 shows the Jira plugin API supports arbitrary reads → keep Option B in
  the roadmap as Phase 5 convenience; Option A remains the spine.
- Phase 1 shows it doesn't → Option B is retired (or reduced to a one-line
  "open in Jira" action); Option A carries everything.
- Phase 0 says "JetBrains-only is fine, VS Code later" → Option B rises, but
  A-PAT is still the smaller v1 and gives VS Code parity for free later.

## Files this plan will touch (when built)

- `modules/config/src/schema.ts` — `jira` config block.
- `modules/jira/` — new module (`scripts/new-module.mjs jira`), registered in
  `scripts/layers.json` (layer 4, alongside `tools`).
- `packages/core/src/core.ts` — provider registration.
- `packages/core` ports — `browser.open` (Phase 3), optional `jira` (Phase 5).
- `hosts/vscode/src/host.ts`, `hosts/jetbrains/.../host/HostRequestHandler.kt` —
  port implementations.
- `hosts/jetbrains/src/main/resources/META-INF/plugin.xml` — optional Jira
  depends (Phase 1/5 only).
- `docs/ai_docs/ARCHITECTURE_NOW.md`, `PROGRESS.md`, new `JIRA.md`.
