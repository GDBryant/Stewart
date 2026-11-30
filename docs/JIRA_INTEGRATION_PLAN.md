# Jira + Confluence integration — build plan

Give Stewart read (later: limited write) access to **Jira** and **Confluence** so the model can:
- pull Jira tickets and Confluence requirements/pages,
- evaluate requirements against existing tickets,
- build a plan, write a spec doc (in Confluence),
- create / update Jira tickets from the spec,
- mark tickets done as work completes,
- mark the corresponding portions of Confluence documents as done.

## Approach: Native capability with browser SSO

Stewart implements the Atlassian REST APIs directly. Auth via a standard OAuth 2.0 / PKCE browser flow; tokens are stored in the IDE's secret store. PAT (Personal Access Token) is supported as a simpler alternative and the fallback for headless/DC environments.

This works identically in **VS Code** and **JetBrains** for **both** Jira and Confluence.

## Current state (verified in this repo)

- **Tool system** — `modules/tools` registers tools with a spec, `requiresApproval`, and an `ApprovalCategory` (e.g. `"MCP:<server>"`, `TRACKER`, `GIT` — `TRACKER` is already anticipated in `modules/tools/src/types.ts`). Gated tools surface a `ToolPreview` (`file` / `command` / `other`) to the webview for approve/deny (`modules/permissions/src/preview.ts`). `ToolRegistry.registerProvider({ id, tools })` is the open-ended extension point; provider-owned tools are wrapped with the provider's category (`modules/tools/test/edgeCases.test.ts`).
- **Host boundary** — `packages/core` `HostPort` is the *only* host-specific surface core may touch: `secrets` (get/set/delete by ref), files, proc, diff, diag, editor, workspace, log. VS Code implements it with the `vscode` API (`hosts/vscode/src/host.ts`); JetBrains implements it over stdio JSON-RPC to the Kotlin plugin (`hosts/jetbrains/.../host/HostRequestHandler.kt`).
- **Secrets** — JetBrains stores them in `PasswordSafe` (`hosts/jetbrains/.../host/SecretStore.kt`, `CredentialAttributes` `generateServiceName("Stewart", ref)`). VS Code uses `SecretStorage`. Core caches secret values in memory for the session and persists through the host (`packages/core/src/handlers/util.ts` — "key applied for this session but could not be saved to the IDE secret store" on failure). So an OAuth token pair fits the existing secret model without a new port.
- **Browser opener** — no `openExternal`-style primitive exists on `HostPort` today. VS Code has `vscode.env.openExternal`; JetBrains has `BrowserUtil.browse`. Either is a trivial one-method port addition (`browser: { open(url) }`).
- **Channels** — irrelevant to this feature (Jira/Confluence are tools, not model channels).
- **Docs gate** — `pnpm check:docs` enforces the module table in `docs/ai_docs/ARCHITECTURE_NOW.md`; any new module or host-port change must update that file in the same commit.

---

## Auth shape (shared Jira + Confluence)

Atlassian Cloud supports two first-party auth paths; self-hosted/DC supports a third:

1. **Atlassian OAuth 2.0 (PKCE)** — the official path for third-party apps (developer.atlassian.com → Create app → OAuth 2.0 scopes). **Single app, single flow, two scope sets:**
   - Jira: `read:jira-work:offline`, `write:jira-work:offline`, `read:jira-user`
   - Confluence: `read:confluence-space.summary:offline`, `read:confluence-content.all:offline`, `write:confluence-content:offline`, `read:confluence-user`
   PKCE flow:
   1. Core generates `code_verifier` + `code_challenge`, builds an `authorize` URL with a **localhost loopback redirect** (`http://127.0.0.1:<port>/callback`).
   2. Host opens the URL in the default browser (`vscode.env.openExternal` / `BrowserUtil.browse`).
   3. A one-shot local HTTP listener (in the sidecar — Node `http` server bound to 127.0.0.1 on an ephemeral port, 5-min timeout) receives the `code`. Loopback works in both hosts; no custom URL scheme, no JCEF round-trip.
   4. Core exchanges `code` + `verifier` for `access_token` + `refresh_token`; stores both in the host secret store under refs like `atlassian:cloud:acme:accessToken` / `...:refreshToken` (per-site keying, shared by Jira + Confluence tools).
   5. `access_token` expiry: silently refresh via the token endpoint (offline access); on refresh failure, re-run the browser flow.

2. **Atlassian Personal Access Token** — user-created in the Atlassian account console. No browser flow at all: the user pastes the token into a settings prompt (existing "secret" prompt pattern from the channel setup wizard), stored in the secret store. **Recommended v1 shortcut**: ~90% of the user value with ~10% of the code, and doubles as the fallback when the browser flow can't complete (headless, no display).

3. **Jira DC / Server & Confluence DC / Server** — modern DC supports PATs (`Authorization: Bearer`). OAuth for older Server requires a registered OAuth consumer (client credentials) — not SSO-friendly; treat DC/Server as PAT-only in v1.

---

## Tool surface (Jira + Confluence)

New `modules/atlassian/` (created with `scripts/new-module.mjs atlassian`):

### Jira tools (category: `TRACKER`)
- `jira.search` — JQL query → issues (title, key, status, assignee, URL).
- `jira.get` — issue key → detail + recent comments.
- `jira.comments` — read comment history.
- v2 (gated, approval category `TRACKER`): `jira.comment`, `jira.transition`, `jira.assign`, `jira.create`, `jira.update`.
- v3 (plan-driven): `jira.planFromSpec` — given a Confluence spec page (or markdown), propose a set of Jira tickets with titles, descriptions, acceptance criteria, story points, links; present as preview for approval; on approve, create them.

### Confluence tools (category: `CONTENT` — new category alongside `TRACKER`)
- `confluence.search` — CQL query → pages/blogposts (title, space, URL, excerpt).
- `confluence.get` — page ID → full content (storage format or markdown), metadata (version, ancestors, labels).
- `confluence.getByTitle` — space + title → page (for "find the requirements page").
- `confluence.children` — page ID → descendant pages (tree walk for spec hierarchies).
- `confluence.labels` — read labels on a page (used to mark "done" sections).
- v2 (gated, approval category `CONTENT`): `confluence.createPage`, `confluence.updatePage`, `confluence.addLabel`, `confluence.removeLabel`, `confluence.addComment`.
- v3 (plan-driven): `confluence.writeSpec` — given a plan/markdown, create or update a spec page with structured sections, each labeled for traceability (e.g., `stewart:ticket:ABC-123`).
- v3: `confluence.markDone` — given a page ID and a section anchor (or label), mark that portion as done (add `done` label, strike-through, or append a status macro).

### Shared auth tools (category: `SETUP`)
- `atlassian.connect` — wizard step: pick Cloud site → browser SSO or paste PAT.
- `atlassian.disconnect` — revoke tokens, clear config.
- `atlassian.test` — verify auth + list accessible Jira projects / Confluence spaces.

Provider registered via `ToolRegistry.registerProvider`; write tools get `requiresApproval: true` with `preview: { kind: "other", category: "TRACKER" | "CONTENT" }` so the webview approval card already knows how to render them. Site config (baseUrl + token ref) in `modules/config`; token resolved lazily from the secret store at call time.

---

## Host wiring

- Add `HostPort.browser: { open(url: string): Promise<void> }` — one-line implementation per host.
- Loopback token listener lives in the sidecar (Node), not the Kotlin/VS Code host — no new host code needed beyond `browser.open`.

---

## Effort estimate

- v1 (PAT + Cloud APIs, reads only): ~10–14 files — shared auth/client + Jira tools + Confluence tools + tests, config schema fields, `core.ts` registration, docs. ≈ **3–4 focused days**.
- Full OAuth PKCE flow + refresh + loopback listener: ≈ **+2 days** (shared by both).
- Write operations (gated): ≈ **+2 days** (Jira create/transition, Confluence create/update/label).
- Plan-driven tools (`jira.planFromSpec`, `confluence.writeSpec`, `confluence.markDone`): ≈ **+3 days** (prompt engineering, preview/approval flow, label-based traceability).

---

## Investigation plan (ordered, each with exit criteria)

### Phase 0 — Scope and threat model (0.5 day)

- Confirm with the user: Cloud or DC or both? Reads-only v1, or do we need write ops on day one? Is VS Code parity required, or is JetBrains-first acceptable? **Is Confluence in scope for v1?** (this plan assumes yes — same auth, parallel tool set).
- Deliverable: 5-line scoping note appended here.

### Phase 1 — PAT build (3–4 days)

1. `modules/config`: per-workspace `atlassian` config block `{ jiraBaseUrl, confluenceBaseUrl, patRef }` (single PAT works for both if scopes permit; or separate refs).
2. `modules/atlassian/`:
   - `auth.ts` — resolve PAT from `ctx.host.secrets.get(patRef)`; shared `atlassian.connect` / `atlassian.disconnect` / `atlassian.test` host requests reusing the existing secret prompt flow.
   - `client.ts` — thin REST wrapper over the existing `Fetcher`:
     - Jira: `search(jql)`, `get(key)`, `comments(key)`; 401 → auth error, 403 → scope hint, rate-limit via `Retry-After` (same pattern as `ChannelError.retryAfterMs`).
     - Confluence: `search(cql)`, `get(pageId)`, `getByTitle(space, title)`, `children(pageId)`, `labels(pageId)`; same error handling.
   - `tools.ts` — `ToolProvider` with all read tools; Jira tools `category: "TRACKER"`, Confluence tools `category: "CONTENT"` (new). Reads default to non-gated (read-only); revisit if ticket/page text can contain PII we don't want auto-loaded.
3. `packages/core/src/core.ts`: register the provider; gate on configured site(s).
   No `HostPort` change needed for PAT.
4. Tests: `modules/atlassian/test/*.test.ts` with a fake Fetcher (positive + negative, ≥90% line / ≥80% branch per repo rules) — 401, 403, 429, malformed JQL/CQL, empty result, oversized page, pagination.
5. Docs: new row in `docs/ai_docs/ARCHITECTURE_NOW.md` module table (`check:docs`), a short `docs/ai_docs/ATLASSIAN.md`, `PROGRESS.md` entry.
6. Exit criteria: in a real Cloud site with a PAT, a chat turn runs `jira.search` and `confluence.search` on live queries and renders results; identical code path in VS Code and JetBrains.

### Phase 2 — OAuth PKCE (2 days, after Phase 1)

1. `HostPort.browser: { open(url) }` — implement in `hosts/vscode/src/host.ts` (`vscode.env.openExternal`) and the JetBrains `HostRequestHandler` (`BrowserUtil.browse`).
2. `modules/atlassian/src/oauth.ts`: PKCE generation, authorize-URL builder (scopes for both Jira + Confluence), token exchange, refresh. Loopback listener in the **sidecar** (`packages/sidecar`) — one-shot 127.0.0.1 HTTP server, ephemeral port, 5-minute self-kill, single-use. Never listens on 0.0.0.0.
3. Secret refs: `atlassian:<host>:accessToken`, `atlassian:<host>:refreshToken` (expiry kept in memory).
4. Wizard integration: "Connect Atlassian" step offering "Browser sign-in" and "Paste token" (the latter = Phase 1 path).
5. Tests: unit tests with fake timers for expiry/refresh; integration test against a mock token endpoint.
6. Exit criteria: full Cloud OAuth round-trip in both hosts; refresh happens silently in tests; killing the IDE mid-flow leaves no dangling listener.

### Phase 3 — Write operations (gated, after Phase 2)

- Jira: `jira.comment`, `jira.transition`, `jira.assign`, `jira.create`, `jira.update` — `requiresApproval: true`, `category: "TRACKER"`, rich preview (issue key + proposed change).
- Confluence: `confluence.createPage`, `confluence.updatePage`, `confluence.addLabel`, `confluence.removeLabel`, `confluence.addComment` — `requiresApproval: true`, `category: "CONTENT"`, preview shows diff or label changes.
- Requires `write:jira-work` / `write:confluence-content` OAuth scopes or write-permission PATs.

### Phase 4 — Plan-driven loop (after Phase 3)

- `jira.planFromSpec` — given a Confluence spec page (or markdown), propose a set of Jira tickets with titles, descriptions, acceptance criteria, story points, links; present as preview for approval; on approve, create them with labels linking back to the spec page/anchors (e.g., `stewart:spec:PAGE-ID#section`).
- `confluence.writeSpec` — given a plan/markdown, create or update a spec page with structured sections, each labeled for traceability (e.g., `stewart:ticket:ABC-123`).
- `confluence.markDone` — given a page ID and a section anchor (or label), mark that portion as done (add `done` label, strike-through, or append a status macro). Called automatically when a linked Jira ticket transitions to Done (webhook or poll), or manually via tool.
- Traceability: each Jira ticket created from spec gets a label `stewart:spec:<pageId>#<anchor>`; each spec section gets `stewart:ticket:<issueKey>`. Bidirectional links rendered in both tools' previews.

---

## Risks and mitigations

- **OAuth loopback on corporate networks** — PAT fallback is the escape hatch; document it in the wizard.
- **Token leak** — tokens only in `HostPort.secrets` (PasswordSafe / SecretStorage); redacted in debug logs per `docs/ai_docs/DEBUG_LOGGING.md`; loopback binds 127.0.0.1 only, single-use, short TTL.
- **PII in tool results** — `jira.search` / `confluence.search` return title + key/status + URL by default; full description/comment/page content behind a `verbose` opt-in arg.
- **Confluence storage format** — Atlassian uses a proprietary storage format (XHTML-like). Tools return markdown (via a small converter) for model consumption; writes accept markdown and convert to storage format. Converter is a pure function, well-tested.
- **Scope creep** — v1 is reads-only for both products. Write ops are Phase 3, plan-driven loop is Phase 4, only after reads prove out in real use.

---

## Files this plan will touch (when built)

- `modules/config/src/schema.ts` — `atlassian` config block (`jiraBaseUrl`, `confluenceBaseUrl`, `patRef`).
- `modules/atlassian/` — new module (`scripts/new-module.mjs atlassian`), registered in `scripts/layers.json`, with `README.md`.
  - `src/auth.ts`, `src/client.ts`, `src/oauth.ts`, `src/tools.ts`, `src/markdown.ts` (storage format ↔ markdown), `index.ts`.
  - `test/*.test.ts`.
- `packages/core/src/core.ts` — register provider.
- `packages/core/src/ports.ts` — add `browser: { open(url: string): Promise<void> }` to `HostPort`.
- `hosts/vscode/src/host.ts` — implement `browser.open` via `vscode.env.openExternal`.
- `hosts/jetbrains/.../host/HostRequestHandler.kt` — implement `browser.open` via `BrowserUtil.browse`.
- `packages/sidecar/src/oauth-listener.ts` — loopback HTTP server (Phase 2).
- `docs/ai_docs/ARCHITECTURE_NOW.md` — module table row + `HostPort` change (`check:docs`).
- `docs/ai_docs/ATLASSIAN.md` — new doc (auth, tool reference, traceability labels).
- `docs/ai_docs/PROGRESS.md` — milestone entries.
- `scripts/layers.json` — add `atlassian` module.