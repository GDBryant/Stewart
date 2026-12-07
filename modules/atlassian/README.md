# @stewart/atlassian

Jira and Confluence Cloud client, credentials and lead tools. Layer 6; depends on `@stewart/kernel`, `@stewart/interaction`, `@stewart/permissions`, `@stewart/tools`. See `docs/ATLASSIAN_INTEGRATION_DESIGN.md` for the build spec.

## M0 spike findings (2026-12-05, <company-url>.atlassian.net, classic API token, Basic auth)

Verified live against a real Cloud site. Sanitized responses in `test/fixtures/`.

### Auth & errors

- Classic API token + email, Basic auth, works: `GET /rest/api/3/myself` → 200 with `accountId`, `displayName`, `emailAddress`, `timeZone` (fixture `myself.json`).
- **401 body is plain text**, not JSON: `Client must be authenticated to access this resource.`
- **404 Jira issue**: `{"errorMessages":["Issue does not exist or you do not have permission to see it."], "errors":{}}` — confirms not-found and no-permission are indistinguishable.
- **404 Confluence page** has a different shape: `{"errors":[{"status":404,"code":"NOT_FOUND","title":"Cannot find a page with id […]","detail":null}]}`.
- **400 invalid JQL** (`POST /rest/api/3/search/jql`): `{"errorMessages":["Error in the JQL Query: …"]}` — surface this verbatim to the model; it is actionable.
- **400 invalid CQL** (`/wiki/rest/api/search`): `{"statusCode":400,"data":{…},"message":"…BadRequestException: Could not parse cql : "}` — yet another error envelope shape.
- **400 invalid transition** POST: `{"errorMessages":["Transition id '99999' is not valid for this issue."]}` — server validates too; the client-side allowed-set check is for better messages, not correctness.
- **400 plain-string comment body**: `{"errors":{"comment":"Comment body is not valid!"}}` — ADF is mandatory.
- Rate-limit headers on ordinary responses: `x-ratelimit-limit: 350`, `x-ratelimit-remaining`, `ratelimit-policy: "jira-burst-based";q=100;w=1` (burst quota, per-second window). 429 was not triggered; `Retry-After` behaviour unverified live — spec keeps the documented ≤10 s single retry.

### Jira reads

- `GET /rest/api/3/issue/{key}?fields=summary,description,status,issuetype,assignee,reporter,parent,labels` → 200. **Keys are case-insensitive server-side** (`bbo-99` → 200); normalize user input to uppercase before sending.
- `description` is **always ADF** (`{type:"doc",version:1,content:[…]}`) when set; `null` when unset. Paragraph nodes may carry `attrs.localId` — ignore attrs on output.
- `status.statusCategory.key` ∈ `new | indeterminate | done`; `status.name` is the workflow-specific label (e.g. "In Development").
- Comments: `GET /rest/api/3/issue/{key}/comment?orderBy=-created&maxResults=N` → `{comments[], maxResults, startAt, total}` — **`total` IS present** here (unlike search). Empty issue: `total: 0`.
- Transitions: `GET /rest/api/3/issue/{key}/transitions` → `{transitions[]}` with `id` (numeric string), `name` (the action label, e.g. "Deployment Ready"), `to.name` (the resulting status, which can differ from the action name!), `to.statusCategory.key`. **Use `to.name` for display, not the transition `name`.**
- Search: `POST /rest/api/3/search/jql` `{jql, maxResults, fields[], nextPageToken?}` → `{issues[], isLast, nextPageToken?}`. **No `total`.** `nextPageToken` present only when `isLast` is false; paging verified end-to-end (page 2 continues in order). The old `GET /rest/api/3/search` returns **410 Gone** with a migration message.
- Error text from JQL parse failures is precise (line/character) — pass through.

### ADF nodes observed in the wild (descriptions + comments)

`doc`, `paragraph`, `text`, `heading` (`attrs.level` 1-6), `bulletList`/`orderedList`/`listItem`, `codeBlock` (content = text nodes, `attrs.wrap` optional), `blockquote`, `hardBreak`, `table`/`tableRow`/`tableHeader`/`tableCell`, `mention` (`attrs.text` **already includes the leading `@`**), `inlineCard` (`attrs.url` only — render as the bare URL), `mediaSingle` wrapping `media` (`attrs.type:"file"`, `attrs.alt` = filename — render as `[attachment: <alt>]`, body not fetchable), `media`. Text marks: `strong`, `em`, `code`, `link` (`attrs.href`), combinations (e.g. link+strong).

### Jira issue create + description update (ASD-3, M1)

Documented from the Atlassian Cloud API reference and the M0-verified client behaviour; **live verification on the altron site is still pending** (no tool path exists yet to `POST /rest/api/3/issue` — it arrives with the `jira_create_issue` tool; re-run this section's checks then and update).

- `POST /rest/api/3/issue` body `{ fields: { project: { key }, summary, description?: ADF, issuetype?: { name }, assignee?: { name } } }` → expected **201** `{ id, key, self }` (fixture `jira-issue-create-201.json`). 400 envelope confirmed M0-style: `{errorMessages:[...]}` (fixture `jira-error-create-missing-project.json`).
- `GET /rest/api/3/issue/{key}?fields=description,descriptionHTML` → `fields.description` ADF (M0: always ADF when set, `null` when unset — same rule as the `getIssue` fields request); `descriptionHTML` is plain HTML, kept for the emptiness cross-check only (fixture pair `jira-description-set.json` / `jira-description-empty.json`).
- `PUT /rest/api/3/issue/{key}?fields=description` body `{ fields: { description: ADF } }` → expected **204** empty; replace semantics (the ADF doc is the new full body).
- All three go through `AtlassianClient`: writes are non-idempotent by default, so no 5xx retry (D12) — already covered by `client.test.ts`.

### Jira summary read + update (ASD-4)

Documented from the Atlassian Cloud API reference and the M1 pattern (the `?fields=…` PUT shape); **live verification on the altron site is still pending** — re-run this section's checks on the first live `jira_edit_summary` run and update.

- `GET /rest/api/3/issue/{key}?fields=summary` → `fields.summary` is a **plain string** (never ADF — Jira summaries are a text field); `""` when unset.
- `PUT /rest/api/3/issue/{key}?fields=summary` body `{ fields: { summary: "<plain string>" } }` → expected **204** empty; replace semantics. The 255-char limit is server-enforced (400 `errorMessages` surface via the client mapping); not checked client-side.
- Non-idempotent write, so no 5xx retry (D12) — same as the description PUT above.

### Jira status-move helper (ASD-5, `jira_move_status`)

Read-only tool; the move itself stays on the approval-gated `jira_transition`.

- `GET /rest/api/3/issue/{key}?fields=status` → current `status.name` (adapter `getIssueStatus`; same shape as the M0-verified `getIssue` fields request — live verification pending the first live run, like the ASD-3/ASD-4 GETs).
- `GET /rest/api/3/issue/{key}/transitions` (M0-verified) → distinct live `to.name` values (deduped, server order) become the prompt options, plus "Leave as is".
- Prompt: `PromptTopic 'jira_status'` — "Move to status <KEY> (currently <status>)?". A chosen target returns `Transition ready: use jira_transition with key <KEY>, transitionId <id> (→ <toStatus>)`; "Leave as is", an empty transition list, and an invalid key (rejected before any network call) all answer with fixed messages and no prompt side effects. No writes, no D17 screening (nothing is posted), no 5xx-retry question (reads may retry per client defaults).

### Jira writes (verified round-trip on a live ticket, cleaned up after)

- `POST /rest/api/3/issue/{key}/comment` with ADF body → **201**, returns the full comment object (`id`, `body` as ADF, `created`, `author`, `self`). Blank-line paragraphs and `hardBreak` round-trip **exactly** as sent.
- `DELETE /rest/api/3/issue/{key}/comment/{id}` → **204**, subsequent GET → 404.
- (Not executed live: transition POST; documented shape is 204 empty.)

### Confluence

- `GET /wiki/api/v2/pages/{id}?body-format=storage` → 200. Top-level: `id, title, spaceId, status, parentId, parentType, position, authorId, ownerId, createdAt, lastModifiedAt?` — note **`lastModifiedAt` is absent**; modified time is `version.createdAt` (of the latest version object) — verify per response: `version: {number, createdAt, …}`. `body.storage = {representation:"storage", value}` (XHTML). `_links.base` = `https://<site>/wiki`, `_links.webui` = `/spaces/<KEY>/pages/<id>/<slug>` → page URL = base + webui.
- `GET /wiki/api/v2/pages/{id}/children?limit=50` → `{results[], _links}`. **Child entries are minimal: `{childPosition, id, spaceId, status, title}` — no `_links`, no URL.** Construct child URLs as `https://<site>/wiki/pages/viewpage.action?pageId=<id>`.
- v2 paging: `_links.next` is a **path beginning `/wiki/api/v2/…&cursor=…`** — prepend `https://<site>` (NOT `_links.base`, which already ends in `/wiki`). Extract `cursor` for `Page.next`.
- **`?parentId=` on `GET /wiki/api/v2/pages` is silently ignored** (same results with/without). Never use it; use `/pages/{id}/children`.
- v1 CQL search `GET /wiki/rest/api/search?cql=…&limit=N&start=M` → `{results[], size, start, limit, totalSize, searchDuration, _links}`. **`totalSize` IS present** (e.g. 1392) — report it as context ("N of ~total pages"). `_links.next` here starts `/rest/api/search?…` — v1 paths prepend `https://<site>/wiki` (the `_links.base`/`context`), opposite of v2. Results carry `content{id,type,title,_links.webui}` and an `excerpt`.
- CQL operator support is limited: `children IS NOT EMPTY` is invalid (400). Use `type=page`, `space`, `text~`, `label`, `parent=<id>` forms.

### Confluence storage XHTML observed in the wild

Tags: `p` (with `local-id`), `br`, `strong`, `h2`, `h3`, `ul`/`li`, `table`/`colgroup`/`col`/`tbody`/`tr`/`th`/`td`, `ac:structured-macro` + `ac:parameter`, `ac:image` wrapping `ri:attachment`. Converter rules pinned by reality:
- **status macro** `<ac:structured-macro ac:name="status"><ac:parameter ac:name="title">COMPLETE</ac:parameter>…</ac:structured-macro>` → render `[COMPLETE]` (extract the `title` parameter).
- `ac:image` → `[image: <ri:attachment ri:filename>]`.
- `ac:structured-macro ac:name="code"` → CDATA in `ac:plain-text-body` → fenced block.
- Tables: header row uses `th`; emit pipe rows.
- Emoji and unicode pass through raw.

### Size distribution (Q2, 50 recent issues across projects)

- 32/50 have ADF descriptions. JSON size: max 9.7 KB, median 1.7 KB. Comment bodies up to 7.3 KB; most issues have ≤ 4 comments.
- Confluence page storage for a real report page: 12.6 KB.
- **Caps confirmed**: description 12 000 chars converted text, comment 2 000 chars each (10 newest), page body 20 000 chars — all comfortably above medians, truncation only for outliers.

### Scoped tokens

Not testable with the available classic token. Unverified: scoped API tokens call `https://api.atlassian.com/ex/{jira|confluence}/{cloudid}/…` per Atlassian docs. The spec's error text mentions this possibility when `myself` fails with 401 on an otherwise valid-looking token.
