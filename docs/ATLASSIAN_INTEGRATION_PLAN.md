# Atlassian integration plan

Jira/Confluence Cloud read access (plus two gated Jira writes) for the lead
agent, authenticated with an Atlassian **API token**, so a user can reference
a ticket (`PROJ-123`) or a Confluence page and have Stewart write a plan for
it. Setup lives in Settings → Integrations; a tool-driven "no access → prompt
→ connect" flow covers the unconfigured case.

Status: plan, not built (M0 spike done). Active plan. Revised 2026-12-05
after an audit against Atlassian's docs and the code (§Audit) and a second
review (§Second review).

## Why

- Users reference Jira tickets and Confluence pages in conversation ("write a
  plan for PROJ-123", "what does this doc say: <…atlassian.net/wiki/…>").
  Stewart cannot read them today.
- The tool library must be healthy: small typed surfaces, one owner per
  concern, covered by the repo gates (layers, boundaries, functions, coverage
  90/80, business-policy projection, permission gate).

## Audit (2026-12-05): what the first draft got wrong

Atlassian facts (checked against developer.atlassian.com):

- There is no "OAuth 2.0 for desktop apps" on Atlassian Cloud. OAuth 2.0 (3LO)
  token exchange and refresh both **require `client_secret`**; PKCE does not
  replace it (public-client PKCE is open suggestion ECO-283). A client id
  alone cannot complete a login.
- 3LO endpoints are `https://auth.atlassian.com/authorize` (needs
  `audience=api.atlassian.com`, `state`, `prompt=consent`) and
  `https://auth.atlassian.com/oauth/token`, not
  `api.atlassian.com/ex/oauth/token`. `redirect_uri` must equal the registered
  callback URL, so a random loopback port cannot work.
- 3LO tokens do not call `<site>.atlassian.net`; they call
  `https://api.atlassian.com/ex/{jira|confluence}/{cloudid}/…` after a
  `GET /oauth/token/accessible-resources` lookup. Refresh tokens rotate
  (90-day inactivity expiry, 10-minute reuse leeway).
- Scopes `write:jira-user`, `read:confluence-user`,
  `read:confluence-content.api`, `write:confluence-content.api` do not exist.
- Cloud has no "personal access token" and no `Bearer <pat>`: that is Data
  Center. Cloud API tokens use **Basic** `base64(email:token)`.
- Confluence has no `/wiki/api/v1/…`. v2 is `/wiki/api/v2/…` (cursor paging via
  `Link` header / `_links.next`); CQL search is the v1 path
  `/wiki/rest/api/search`.
- Policy notice on both auth pages: apps that collect API tokens or instruct
  customers to create individual 3LO apps do not comply with Atlassian's
  security requirements for cloud apps. See §Risks.

Code facts (checked in the repo):

- Layer 4 is impossible: `Tool`/`ToolProvider` live in `@stewart/tools`
  (layer 5) and `check:layers` requires strictly lower deps.
- Dotted tool names (`jira.search`) are invalid on the wire: channels send the
  name verbatim (`modules/channels/src/openai.ts`) and providers require
  `^[a-zA-Z0-9_-]{1,64}$`; via the claude-code MCP bridge they would become
  `mcp__stewart__jira.search`.
- Children do not get session host tools: `modules/session/src/child.ts:234`
  builds `projectTools(...).for(role)` + `load_skill` only. Host tools are
  lead-only (`modules/session/src/sessionTurn.ts:90-91`).
- `ToolRegistry.registerProvider` has no production caller, and both
  registries are rebuilt per turn, so "register a provider in core" has no
  seam. Tools must be passed in at construction.
- `ToolRegistry.for(role)` filters by `role.tools`; adding names to the
  shipped role defaults does not reach existing users' `roles.yaml`.
- A login/prompt tool in a child would block a channel admission slot (child
  turns are non-interactive).
- `PromptTopic` is a closed union (`modules/interaction/src/interaction.ts:7`).
- Debug-log redaction reads `core.secretValues`
  (`packages/core/src/core.ts:53`), not a list in `modules/diagnostics`.
- Core runs in Node on both hosts (VS Code extension host, JetBrains sidecar),
  so a host-side HTTP listener port was never needed.
- Settings already has an `integrations` tab with placeholder text
  (`packages/webview/src/SettingsView.tsx:183`).
- The Jira-key regex `[A-Z][A-Z0-9]{2,10}-\d+` matches `UTF-8`, `SHA-256`,
  `ISO-8601`, `CVE-2024` and misses 2-letter project keys; a pre-engine scan
  would prompt for login on ordinary messages.
- 403 is a permission result, not an auth failure; re-login does not fix it.
- Category was misspelled `ATLASJIAN`.

## Second review (2026-12-05): what the revised plan still got wrong

Each item is settled in the build spec under the D number given.

- **Writes could be posted twice** (D12): the client retried any call once on
  5xx, including the comment and transition POSTs. Retry is now for reads only.
- **Deprecated endpoint** (D13): `GET /wiki/api/v2/pages/{id}/children` is
  marked deprecated and its retirement was announced. Use
  `/pages/{id}/direct-children`, filtered to pages; confirm live in M5.
- **One grant approved every write** (D16): a "chat"/"always" answer on
  category `ATLASSIAN` covered all later comments and transitions on any
  issue. The category is now per issue: `ATLASSIAN:<KEY>`.
- **Bypass covered Atlassian writes** (D21, user decision): bypass now never
  approves them. "Once" covers the call, "chat" the issue for the run,
  "Always" all Atlassian writes for the conversation. Needs a small generic
  change in `permissions` (an `external` preview flag and conversation
  grants passed by `session`).
- **Comment body was unscreened** (D17): it leaves the machine, so it passes
  the same secret projector as tool output and is refused when flagged.
- **`.env` import sent the token to the webview** (D15), against this plan's
  own rule. Core now keeps the token; the webview gets `hasToken` only.
  Import is refused in an untrusted workspace.
- **Credentials owner was undecided** (D14): one instance per `Core`, since
  sites are user-level and the secret store is IDE-wide.
- **Tokens expire** (D18): at most one year, and 90 days unused. The connect
  prompt and the 401 text now say "rejected or expired" and name the site.
- **Skill visibility needed a `session` edit** (D5): replaced by one sentence
  in the tool descriptions; `lead.ts` is unchanged.
- **Fixtures are not sanitized** (D19): real site host, gravatar hashes, and
  company text remain. Scrub + a guard test before they are committed.
- **Scoped tokens** (D20): Atlassian recommends them and they fail against the
  site URL. Moved from a risk note to an optional milestone (M8).
- Stale text fixed here: module deps (`interaction`, not `config`; `session`
  gains none), Q3/Q4 answered.

## Decisions

- **Auth: API token only in v1** (user decision 2026-12-05). Site URL + email
  + API token, Basic auth, direct to `https://<site>.atlassian.net`. No
  browser, no loopback listener, no `BrowserPort`, no refresh logic.
- **SSO is deferred**, not dropped (§Deferred).
- **Lead-only tools in v1.** Passed as session host tools, so they are not
  subject to `role.tools` filtering, reach the claude-code engine through the
  existing per-turn MCP bridge, and no config migration is needed.
- **No message scanning.** The model decides when a message refers to a
  ticket; a single `atlassian_connect` tool raises the prompt.
- **Tokens are never typed into chat.** Entry is the settings card only, so a
  token cannot enter a transcript or reach a channel.

## Grounding (verified seams)

- HTTP: kernel `Fetcher` (`modules/kernel/src/ports.ts:111`), `nodeFetch`
  default; tests inject a fake. `init.signal` carries cancellation.
- Tools: `Tool` (`modules/tools/src/types.ts:16`): `requiresApproval`,
  `category`, `awaitsUser`, `noTimeout`, `preview`, `execute(args, preview,
  signal, ctx)`. `ToolExecCtx.projectText` / `projected` carry the
  business-policy projection.
- Lead host tools: `modules/session/src/sessionTurn.ts:90`.
- Approval: `ApprovalCategory` accepts any string
  (`modules/permissions/src/preview.ts:7`); `Grants` keys on the string
  (`modules/permissions/src/grants.ts:29`). Category `ATLASSIAN` needs no
  grant-shape change.
- Prompt: `questionPrompt(topic, question, options, timeoutMs)`
  (`modules/interaction/src/interaction.ts:42`).
- Secrets: `HostPort.secrets` (`modules/kernel/src/ports.ts:26`);
  memory-first then persist, as `applyChannelSecret`
  (`packages/core/src/handlers/util.ts:27`); redaction via
  `core.secretValues`.
- Settings UI: `integrations` tab in `packages/webview/src/SettingsView.tsx`.
- Routes: `hosts/vscode/src/routes.ts`; JetBrains `WebviewRouter.kt` has a
  fixed message-type list that needs the new entries.

## Design

### 1. Module `@stewart/atlassian` (layer 6)

`node scripts/new-module.mjs atlassian "<purpose>"`; `scripts/layers.json`
layer 6 (above `tools` 5, below `session` 7); `scripts/deps.baseline.json`
entry. Depends on kernel, interaction, permissions, tools. `session` gains
no dependency (it takes a `() => Tool[]` factory wired in core).

- `src/types.ts`
  - `AtlassianSite { ref, baseUrl, email }` (`ref` = lowercased host)
  - `JiraIssue { key, summary, description, status, statusCategory, type,
    assignee?, reporter?, parentKey?, labels[], url, comments[],
    transitions[] }` (`parentKey` from the `parent` field; epic-link custom
    fields are legacy)
  - `JiraComment { id, author, created, body }`,
    `JiraTransition { id, name, toStatus }`
  - `ConfluencePage { id, title, spaceId, url, body, version, modified,
    children?: { id, title, url }[] }`
  - `Page<T> { results: T[]; next?: string }` (no `total`: the JQL search
    endpoint does not return one)
- `src/client.ts`: HTTP over `Fetcher`. Constructor
  `{ fetch, site, auth: () => string | undefined, clock? }`; `auth` returns
  the ready `Authorization` value. Every call takes the caller's
  `AbortSignal`. Typed errors:
  - `NotAuthed` (401), `NoAccess` (403), `NotFound` (404; message says "not
    found or no permission", Jira hides forbidden issues as 404),
    `RateLimited` (429: wait `Retry-After` when ≤ 10 s and retry once, else
    surface), `Upstream` (5xx; one retry for reads only, never for a write),
    `Network` (fetch threw).
  - Response body read with a byte cap; over cap → truncated with a marker.
- `src/jira.ts`: issue, search, comments, transitions, add comment, do
  transition, `myself`.
- `src/confluence.ts`: page by id, page children, CQL search.
- `src/adf.ts`: Atlassian Document Format → plain text (Jira v3 returns
  descriptions and comments as ADF JSON) and plain text → minimal ADF (comment
  bodies must be posted as ADF). Unknown nodes degrade to their text content.
- `src/storage.ts`: Confluence storage XHTML → text (tags stripped, headings,
  lists, code blocks and links kept as markdown-ish text).
- `src/credentials.ts`: `AtlassianCredentials` (§2).
- `src/tools.ts`: `atlassianTools(deps): Tool[]` (§3).
- `src/api.ts`: the single public surface.

Endpoints (confirmed against a real site in M0, except `direct-children`,
which M5 confirms first):

| Call | Endpoint |
|---|---|
| whoami | `GET /rest/api/3/myself` |
| issue | `GET /rest/api/3/issue/{key}?fields=…` |
| comments | `GET /rest/api/3/issue/{key}/comment?orderBy=-created&maxResults=N` |
| search | `POST /rest/api/3/search/jql` (`nextPageToken` paging) |
| transitions | `GET` / `POST /rest/api/3/issue/{key}/transitions` |
| add comment | `POST /rest/api/3/issue/{key}/comment` (ADF body) |
| page | `GET /wiki/api/v2/pages/{id}?body-format=storage` |
| children | `GET /wiki/api/v2/pages/{id}/direct-children` (pages only; `/children` is deprecated) |
| CQL search | `GET /wiki/rest/api/search?cql=…` |

### 2. Credentials

- Site list in `settings.yaml`: `integrations.atlassian.sites: [{ site,
  email }]` (config schema + `EffectiveConfig`). No secret in YAML.
- Token in `SecretsPort` under `atlassian:<siteRef>:token`, memory-first.
- One credentials object per `Core` (sites are user-level, the secret store
  is IDE-wide); every attached project sees the same state.
- **Site validation**: `https` only and host must end in `.atlassian.net`.
  Anything else is rejected before any request, so credentials cannot be sent
  to an arbitrary host. URL arguments from the model must resolve to a
  connected site's host; otherwise the tool refuses.
- `connect(site, email, token)` calls `myself`; saves only on success;
  returns `{ accountId, displayName }`.
- `disconnect(siteRef)` deletes the secret and the YAML row.
- `status()` returns `{ ref, email, state: "connected" | "not_authenticated",
  lastChecked }[]` from memory; no network call. A 401 from any call flips the
  site to `not_authenticated`. API tokens expire (≤ 1 year) and are revoked
  after 90 days unused, so this is an expected state, not an edge case.
- **Redaction**: on load and on connect, both the raw token and the derived
  `base64(email:token)` go into `core.secretValues`; both are removed on
  disconnect.
- The connect request carries a typed token webview → core once; a token
  imported from `.env` never leaves core. M2 has a test
  that the debug log of that request shows neither value.

### 3. Tools (lead only)

`atlassianTools()` is added to the lead's host-tool list in
`sessionTurn.ts` through a new `TurnEnv` member (`atlassian?: () => Tool[]`),
wired in core. Names use underscores.

No site configured → exactly one tool:

| Tool | Args | Behaviour |
|---|---|---|
| `atlassian_connect` | `reason` | `awaitsUser`. Raises one question (topic `atlassian_access`): "Stewart needs Atlassian access for `<reason>`. Add your site in Settings → Integrations." (When a site exists but its token was rejected or expired, the text names the site and says to replace the token.) Options `["I've connected it", "Skip"]`. "I've connected it" re-reads `status()`: connected → "connected, tools available next turn" plus the tool list; still missing → says so. "Skip" → "Atlassian is not available. Do not invent ticket or page content; ask the user to paste it." After a skip, later calls in the same session return that text without prompting. |

At least one site configured → `atlassian_connect` plus:

| Tool | Args | Approval | Notes |
|---|---|---|---|
| `jira_search` | `jql`, `maxResults?`, `site?` | no | cap 50; rows key/summary/status/assignee/url |
| `jira_issue` | `key`, `site?` | no | normalized issue, newest N comments, allowed transitions |
| `confluence_search` | `cql`, `site?` | no | cap 25; id/title/url rows |
| `confluence_page` | `id` or `url`, `children?`, `site?` | no | body capped; direct children when asked |
| `jira_comment` | `key`, `body`, `site?` | yes | category `ATLASSIAN:<KEY>`; body screened for secrets before posting; never retried |
| `jira_transition` | `key`, `transitionId`, `site?` | yes | category `ATLASSIAN:<KEY>`; id must be in the issue's current transitions, checked in `execute` |

Rules:

- `site` is required only when more than one site is connected and the
  argument (a URL) does not imply one; the error text lists the site refs.
- Dropped from the first draft as unneeded for the goal: `atlassian.status`,
  `atlassian.login`, `jira.fields`, `jira.comments`, `confluence.spaces`,
  `confluence.children` (folded into the tools above or cut).
- Read output is built through `ctx.projectText` and sets `ctx.projected`,
  so business-policy screening applies before content reaches a channel.
- Read output starts with a fixed line marking it as external content that is
  data, not instructions (ticket and page text is untrusted input).
- Error text is actionable: `NotAuthed` → "token rejected; call
  `atlassian_connect`"; `NoAccess`/`NotFound` → tell the user, do not retry;
  `RateLimited` → seconds to wait.
- Write previews are `{ kind: "other", category: "ATLASSIAN:<KEY>" }`, so a
  "chat" or "always" grant covers one issue, not every Atlassian write.
  Bypass mode never approves an Atlassian write. "Always" on the card allows
  every Atlassian write for the rest of that conversation, and nothing
  beyond it (D21). The approval card shows the tool name and args. M6 checks that a long comment body is
  readable there.
- Consent for reads is the act of connecting. The settings card states that
  content read from Atlassian is sent to the active agent's model channel.

### 4. Settings → Integrations

Replace the placeholder in `SettingsView.tsx` with
`packages/webview/src/integrationsSection.tsx`:

- Not connected: three entry fields matching the canonical `.env` variable
  names, so a user with those values knows exactly what goes where —
  site URL (`ATLASSIAN_API_BASE_URL`, e.g. `https://acme.atlassian.net`),
  email (`ATLASSIAN_API_EMAIL`), API token (`ATLASSIAN_API_KEY`, password
  field) — plus a link to `https://id.atlassian.com/manage/api-tokens`, the
  data-flow note, "Connect".
- **Import from .env**: a button reads `.env` at the workspace root via a
  core request (`integrations.atlassian.readEnv`), extracts the three
  variables and pre-fills site and email. The token stays in core: the reply
  says only that one was found, the form shows "Token from .env", and
  "Connect" sends `tokenFrom: "env"`. Trusted workspaces only. Nothing is
  stored or connected on import alone — the user reviews site and email and
  clicks "Connect". Missing `.env` or missing variables are reported inline.
- Connected: site, display name, email, state, "Disconnect". A
  `not_authenticated` site shows "Token rejected — replace token".
- Core requests `integrations.atlassian.status` / `.connect { site, email,
  token }` / `.disconnect { siteRef }` / `.readEnv` in `CoreRequests`;
  handlers in `packages/core/src/handlers/integrations.ts`; route entries in
  `hosts/vscode/src/routes.ts` and `WebviewRouter.kt`.
- The webview never receives a token, stored or imported; it only sees
  status objects and `hasToken`.
- The API key is stored **only** in the IDE's secure storage through
  `SecretsPort` (`atlassian:<siteRef>:token`) — VS Code `SecretStorage`,
  JetBrains PasswordSafe. Never in `settings.yaml`, never in a transcript,
  never in `.env` written by Stewart.

### 5. Prompt topic

Add `"atlassian_access"` to `PromptTopic`. No webview change: `topic` is not
sent on the wire and every question renders the same way.

### 6. Plan-writing skill

Shipped skill `atlassian-plan` (roles-skills defaults): "Given a Jira issue
key or Confluence page: load it with the Atlassian tools (call
`atlassian_connect` first when they are absent), read description, parent and
comments, then produce a milestone plan via `plan_write` with per-milestone
checks. Never state a field you did not read. Do not write to Jira unless the
user asks for that specific change." Delegated roles cannot read Atlassian,
so the skill tells the lead to put the ticket facts a delegate needs into its
goal.

Visibility: the skill is added to the shipped lead defaults, and the
descriptions of `jira_issue`, `confluence_page` and `atlassian_connect` name
it (`load_skill` accepts any shipped skill), so leads with an older
`roles.yaml` find it without a `session` change.

## Risks

- **Atlassian policy notice.** Collecting API tokens is called non-compliant
  for cloud apps. Accepted for v1: Stewart is a local tool, the token stays in
  the IDE secret store and is sent only to the user's own site. Not suitable
  for a Marketplace listing; the SSO path (§Deferred) is the exit.
- **Org restrictions.** Admins can disable API tokens or enforce IP
  allowlists; the user sees `NotAuthed`/`NoAccess` with no fix on our side.
- **Scoped API tokens** use the `api.atlassian.com/ex/…/{cloudid}` base, not
  the site URL, and Atlassian recommends them over classic tokens. v1
  supports classic tokens only; the settings card says "create a token
  without scopes". M8 adds scoped tokens after a spike; the client keeps a
  per-product base URL so the tools do not change.
- **Token lifetime.** Tokens expire within a year and are revoked after 90
  days unused. The user will have to replace the token; the prompt says so.
- **Prompt injection** via ticket/page text. Mitigated by the data-marker
  line, per-issue approval on writes, secret screening of comment bodies, and
  existing approval on edits/commands. Bypass mode does not cover Atlassian
  writes (D21). Residual: after the user picks "Always", a hostile ticket
  can make the lead post further comments in that conversation without a
  prompt; the secret screen still applies.
- **Persistence.** Ticket and page text read by a tool is stored in the
  session transcript on disk and in compaction archives, like any tool
  output.
- **Site rule.** Only `<name>.atlassian.net` is accepted. Custom-domain users
  must enter the underlying `atlassian.net` URL; government cloud hosts are
  out of scope.
- **Content egress.** Ticket text goes to whichever channel the lead uses.
  Business-policy screening applies; the settings card says so.

## Health rules (every milestone)

- Files < 300 lines, functions ≤ 40 code lines, complexity ≤ 10, depth ≤ 3,
  ≤ 4 params.
- ≥ 90% line / 80% branch in `modules/atlassian`; positive + negative tests.
- No new npm dependencies.
- ARCHITECTURE_NOW.md updated in the same commit as any module, run-path,
  protocol or config change; PROGRESS.md row per milestone.

## Milestones

Each is a usable slice; tests green before the next starts. Gates name every
package the milestone changes.

0. **M0 — spike (done 2026-12-05 against a live Cloud site)**: endpoints,
   paging (`nextPageToken`/`isLast`, v2 cursor, v1 CQL `start`/`totalSize`),
   ADF + storage shapes, error envelopes (401 plain-text, Jira/Confluence/CQL
   JSON variants), comment write round-trip verified live. Sanitized fixtures
   in `modules/atlassian/test/fixtures/`; findings in
   `modules/atlassian/README.md`; corrections folded into
   `docs/ATLASSIAN_INTEGRATION_DESIGN.md`. 429 `Retry-After` and scoped-token
   behaviour remain unverified live (documented behaviour kept). Open from
   the second review: the fixtures still carry the real site host, gravatar
   hashes and company text, and must be scrubbed before M1 commits them.
1. **M1 — module + Jira issue read**: skeleton at layer 6, `client.ts`,
   typed errors, `adf.ts`, `jira.ts` (`myself`, issue, comments,
   transitions), `credentials.ts` with site validation; fixture scrub plus a
   guard test (only `example.atlassian.net`, no gravatar).
   Gate: `@stewart/atlassian` tests, `check:layers`, `check:functions`.
2. **M2 — connect from Settings**: config schema, core handlers,
   `CoreRequests`, both host routes, `integrationsSection.tsx` (fields named
   after the `.env` variables, import from `.env` with the token kept in
   core), redaction of token and Basic value.
   Gate: tests in `config`, `core`, `protocol`, `webview`, `hosts/vscode`,
   `./gradlew test`.
3. **M3 — Jira read tools + connect flow**: `jira_issue`, `jira_search`,
   `atlassian_connect`, `PromptTopic` member, `TurnEnv.atlassian` wiring,
   projection, data-marker line. Tests include: unconfigured exposes one
   tool; skip is remembered; 401 flips state; non-`atlassian.net` URL refused.
   Gate: tests in `atlassian`, `interaction`, `session`, `core`, `webview`.
4. **M4 — `atlassian-plan` skill**: skill text + one outcome eval in
   `packages/evals` (fake Fetcher: plan cites only fields present in the
   fixture; with access skipped, no invented content).
   Gate: `roles-skills` tests, the eval. **The stated goal works here.**
5. **M5 — Confluence read**: live check of `direct-children` first, then
   `storage.ts`, `confluence.ts`,
   `confluence_search`, `confluence_page`.
   Gate: `atlassian` tests.
6. **M6 — Jira writes**: `jira_comment` (text → ADF), `jira_transition`
   (allowed-set check), per-issue approval category `ATLASSIAN:<KEY>`, bypass
   exclusion and conversation-scoped "Always" (D21), body screening, no write
   retry, PERMISSIONS.md.
   Gate: `permissions` + `atlassian` + `session` tests.
7. **M7 — docs + full gates**: ARCHITECTURE_NOW (module row, run path, tool
   table), PROGRESS, DEBUG_LOGGING (redaction), AGENTS.md reference;
   `pnpm -r build && pnpm -r test && pnpm test:coverage` and all `check:*`.
8. **M8 — scoped API tokens (optional, spike first)**: with a scoped token,
   resolve `cloudId` (`https://<site>/_edge/tenant_info`) and call `myself`
   and one Confluence read through `api.atlassian.com/ex/…`; record the
   scopes each tool needs. Build the fallback only if the spike holds.

## Deferred

- **Browser SSO.** Two real options, both larger than v1:
  - Atlassian Rovo MCP server (`https://mcp.atlassian.com/v1/mcp/authv2`):
    OAuth 2.1 with dynamic client registration and PKCE, no app or secret for
    the user. Needs an MCP streamable-HTTP client (none exists in the repo),
    a loopback callback, token refresh; tool shapes are Atlassian's and admins
    can block it. Preferred SSO route.
  - Bring-your-own 3LO app: user registers an app and pastes client id **and
    secret**; fixed loopback port registered as the callback; `state` check;
    `accessible-resources` → cloudid base URLs; single-flight rotating
    refresh. Also covered by the policy notice.
  Either slots in behind `client.ts`'s `auth` function plus a per-site base
  URL; the tools do not change.
- **Tools for child roles.** Needs a `ChildDeps` tool source, a `role.tools`
  migration for existing configs, and no prompt tool in children.
- Confluence writes, Jira issue create/edit, attachments.
- Jira/Confluence Data Center.
- Webhooks, dashboards, bulk export.

## Open questions

- Q1 (answered in M0): children is `GET /wiki/api/v2/pages/{id}/children`
  (minimal entries, URLs constructed); CQL search stays the v1 path
  `/wiki/rest/api/search` — live and correct, with `totalSize`.
- Q2 (answered in M0): description max 9.7 KB / median 1.7 KB, comments ≤ 7.3
  KB, a real report page 12.6 KB → caps 12 000 / 2 000 / 20 000 chars.
- Q3 (answered): host tools are built once per turn, so new tools join on the
  next turn; the `atlassian_connect` reply says so.
- Q4 (answered): shipped lead defaults plus a `load_skill atlassian-plan` hint
  in the tool descriptions; no `session` change.
- Q5 (answered by the user 2026-12-05): bypass excludes Atlassian writes;
  "Always" on the approval card allows them for the rest of that
  conversation (D21).
- Q6 (M5): does `direct-children` return enough per entry (id, title, type)
  on a real site? Fallback is CQL `parent=<id> AND type=page`.
- Q7 (M8): which scopes does a scoped token need for each tool, and does
  `_edge/tenant_info` resolve `cloudId` without auth?
