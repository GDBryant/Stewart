# JetBrains webview routing: Refresh Agents freeze

Status: implemented 2026-12-06 (steps 1–4 code + unit coverage; packaged-plugin PyCharm verification still manual). Incident: 2026-12-06, PyCharm 2026.3.

## Evidence and scope

- The live JVM dump showed an idle Swing event-dispatch thread (EDT) and a
  `CefHandlers-execution-0` worker parked in `WebviewRouter.call()`'s
  `CompletableFuture.get()` while holding `routeLock`. The stack came from the
  JCEF JS-query callback.
- The Stewart debug log recorded an `ask_user` prompt asking whether to register
  32 new models. `models.refresh` awaits that answer before returning its RPC
  result. Ending the sidecar unblocked the callback in the second dump. This
  proves the blocked callback, not that every affected editor or plugin shared
  that worker.
- `chat.answer` already bypasses `routeLock`, but that cannot help if JCEF has
  not returned from the earlier callback. It also calls `Link.request`, whose
  synchronous stdin write and flush can block before it returns a future.
- `SettingsView` and `ChatView` already render pending questions. Keep that
  behavior; no new banner or tab switch is needed. The fix is at the JetBrains
  host boundary. Keep core refresh logic, JSON-RPC, and VS Code routing intact.

## Design

### 1. Enqueue at the JCEF boundary

The query handler delegates to a panel-owned router and returns after parsing,
validation, a non-blocking link snapshot, and non-blocking admission. It never
waits for a route, takes a lock held during I/O, writes to the sidecar, executes
JavaScript, or touches editor APIs. Malformed input and queue rejection publish
errors through the same asynchronous panel reply path, not from the callback.

Use two bounded, single-worker FIFO lanes on existing JVM concurrency primitives.
Start workers lazily, give them distinct diagnostic names, and own both through
the panel lifecycle. Do not add a routing dependency or a shared concurrency
framework.

| Lane | Messages | Contract |
| --- | --- | --- |
| Ordered | All other messages, including `models.refresh` | Preserve admission order through completion; keep `config.set` then `config.get`, and `history.delete` then `history.list`, together on the same lane. |
| Control | `chat.answer`, `chat.approve`, `chat.cancel`, `chat.steer` | Preserve send order within the lane; do not wait for RPC completion before sending the next control. Never queue controls behind an ordinary RPC future. |

Use named, fixed queue capacities (initially 64 waiting ordinary messages and 16
waiting controls per panel), a non-blocking offer, and explicit rejection. Never
run rejected tasks on the caller, silently drop a live request, or automatically
retry a mutation. A rejected control gets a visible error with recovery guidance
if an answer cannot be delivered; the webview currently removes the card
optimistically, so don't tell the user to retry a card that may no longer exist.
Test saturation with small injected capacities.

Keep the existing reply shaping and ordered route handlers; blocking `.get()`
is allowed only on the ordered worker. Remove `routeLock`: the lane owns
serialization. Capture errors both at admission and during execution or future
completion, including wrapping control-lane dispatch in `try/catch (Throwable)`
so a synchronous `request()` throw still publishes `errorResult` without
stopping the worker. Failure must not stop a lane. Ordinary requests can still
wait behind an unanswered refresh, intentionally; controls and the IDE UI must
not. The sidecar dispatches requests concurrently, so it can receive
`chat.answer` while refresh awaits it. Both lanes still share one stdin pipe: a
stuck transport can stall delivery, but it must not park JCEF or the EDT. Do
not add a blanket timeout to a valid interaction wait.

### 2. Bind work to the admitting connection and panel

- Snapshot the ready `Link` identity at admission via a minimal `RpcLink`
  interface (`val closed: Boolean`, `fun request(method, params)`) implemented
  by `Link`, supplied by a single `currentLink: () -> RpcLink?` seam on
  `WebviewRouter` (replacing separate `request` and `linkReady` lambdas). On
  `SidecarSupervisor`, expose `activeLink(): Link?` returning `link` only when
  `state == RUNNING && !link.closed`—no second lifecycle counter. Carry the
  captured `RpcLink` through every RPC in that route (`config.set`→`config.get`,
  `history.delete`→`history.list`, `skills.open`→`config.get`→`skills.save`).
  If the link is absent or closed, fail non-bootstrap work immediately via the
  async reply path without touching `supervisor` when the worker runs. A
  retired link may fail a racing write; never replay it.
- Keep the existing bootstrap drop rules for `ready`, `config.get`,
  `permissions.bypass`, and `slash.list` when the captured link is unavailable
  or retired. Keep `sidecar.ready` rebootstrap on the new connection. Update
  the existing `WebviewRouterTest` case that expected non-bootstrap messages to
  invoke `request` while down so it asserts the immediate failure reply instead.
- On link loss, settle in-flight futures via `Link.close`. Make `closed`
  check-and-set, `pending` registration (`request`), and `pending` drain
  (`close`) atomic under the existing `synchronized(pending)` lock so `close`
  cannot miss a concurrently registered future or invoke `onClose` twice.
  Complete futures and perform pipe I/O outside that lock; skip `writeLine` if
  already closed and fail/remove the registered future if `writeLine` throws a
  non-`IOException`. Fail stale queued actions as they are drained; they must
  not issue RPCs on the new link, including follow-up reads.
- Give `StewartPanel` one `Disposable` lifecycle for its router and browser,
  and register it with the tool window `Content` in
  `StewartToolWindowFactory.kt` (currently unwired). On disposal: mark closed
  first, reject new admission, remove the panel from
  `StewartProjectService.panels`, dispose the panel-scoped `LafManagerListener`
  message-bus connection (currently scoped to the project service), discard
  queued work for that panel, and interrupt waits with `shutdownNow()` without
  awaiting termination on the EDT or JCEF. Do not close a shared project link
  merely because a panel closes. Suppress interrupt/late-result publication and
  deferred editor opens after disposal. Already-issued sidecar work is not rolled
  back.

### 3. Preserve UI and recovery contracts

- Use a single panel-owned handoff for router replies, sidecar events, and
  lifecycle notifications. Schedule browser publication asynchronously on the
  EDT via unconditional `invokeLater` (never short-circuiting when already on
  EDT, so EDT-originated `sidecar.ready` cannot jump ahead of queued reader or
  worker replies), recheck panel lifetime there, and dispose the browser on
  that same context. Guard `runScript`/`applyTheme` with the same disposal
  check. Keep JavaScript publication out of the query callback and the RPC
  reader; verify the handoff with real JCEF. Preserve enqueue order for
  dependent events and replies; do not impose global reply ordering across the
  two lanes.
- For `skills.open`, run `LocalFileSystem.getInstance().refreshAndFindFileByIoFile(f)`
  on the ordered worker (off EDT), then dispatch
  `FileEditorManager.getInstance(project).openFile(vf, true)` via `invokeLater`
  after checking `!project.isDisposed && !panel.isDisposed`. Keep the existing
  skill-copy behavior and do not wait on EDT from an RPC worker.
- Translate all live-panel refresh failures (closed or missing link, failed
  future, rejected submission) to the existing
  `{type:"models.refresh.result",ok:false,error}` shape, matching VS Code. A
  generic `error` does not clear `refreshBusy`. Keep the existing typed
  `chat.send`/`chat.steer` and Atlassian error shapes.
- Verified gap in `packages/webview/src/stateReplies.ts`: `onSidecarReady()`
  currently patches only `{ lastError: undefined }`, so pending `questions`,
  `approvals`, `refreshBusy`, and `busyRunId` survive a sidecar disconnect and
  leave stale cards or a disabled Refresh Agents button. Update
  `onSidecarReady()` to clear
  `{ lastError: undefined, questions: [], approvals: [], refreshBusy: false, busyRunId: undefined }`
  (preserving `items` and `sessionId`) before re-posting bootstrap messages. Do
  not clear current questions on an ordinary error. In
  `StewartProjectService.wireLink(link)`, gate `pushInbound` on
  `supervisor?.link === link && !link.closed` so late events from a retired
  link's reader thread cannot repopulate state after `sidecar.ready`. No new
  wire message is needed.

## Build order and acceptance

| Step | Work and likely files | Exit criterion |
| --- | --- | --- |
| 1. Prove the failure | Add a latch/future-based regression in `WebviewRouterTest.kt`: simulate the same caller submitting refresh then answer; the fake sidecar completes refresh only after receiving the answer. | Fails on the old path without hanging the test runner. A separate blocked `request()` stub demonstrates that returning a future is not enough. |
| 2. Move the boundary | Implement the two lanes, `RpcLink` seam, and typed refresh failure in `WebviewRouter.kt`; wire `activeLink()`, admission, EDT publication, and `Content` disposal in `SidecarSupervisor.kt`, `StewartPanel.kt`, `StewartProjectService.kt`, and `StewartToolWindowFactory.kt`. | Refresh/answer round-trip succeeds on the real dispatcher. Existing bootstrap, reply shape, configuration/history ordering and control tests pass (with the down-link non-bootstrap test updated to assert immediate failure). Saturating the ordinary queue cannot block a control; rejection is visible. |
| 3. Prove lifecycle isolation | Harden `request`/`close` atomicity in `Link.kt`, gate retired-link events in `StewartProjectService.wireLink`, clear stale interaction state in `packages/webview/src/stateReplies.ts`, and cover races in `LinkTest.kt`, `WebviewRouterTest.kt`, `StewartPanelTest.kt`, and `packages/webview/test/bypass.test.tsx`. | No mutation is replayed to a replacement link, `onClose` fires at most once, no late reply opens a disposed browser/editor, retired-link events are dropped, and restart clears stale questions/approvals/`refreshBusy`/`busyRunId` without dropping chat items. |
| 4. Prove the shipped path | Rebuild webview (`pnpm -r build`) before JCEF/plugin runs. Extend `e2e/WebviewE2ETest.kt` to exercise a real JCEF query with the real router and a controlled pending refresh. Build and use the packaged plugin for the original PyCharm scenario. | The Settings question renders without leaving Settings, the IDE remains responsive while it is unanswered, answering clears busy, and a disconnect/restart does not leave a stale card or a disabled Refresh Agents button. |

Steps are sequential; checkpoints are the dispatcher regression after step 2
and the packaged-plugin verification after step 4. Use bounded waits and
barriers, not sleeps or inline executors in concurrency tests. Inject request/
publication seams, not a substitute for the dispatcher being tested. Cover
malformed input, synchronous request throws, exceptional futures, worker
recovery, stale bootstrap/ordinary/control work, panel/content disposal during
a pending wait, and positive/negative Vitest cases for `sidecar.ready` vs
ordinary errors.

## Health gates and release

- Preserve one owner per concern: router for admission/order/reply shape,
  `Link` for transport, supervisor for link lifecycle, panel for browser
  affinity/disposal. Keep the existing route table as the source of truth.
  Avoid another router registry, an extra lock across RPC waits, a new module,
  or widening interfaces outside `hosts/jetbrains` beyond the targeted
  `onSidecarReady()` reset in `packages/webview`.
- Keep functions small and explicit about their thread and lifetime boundaries.
  Don't relax existing boundaries, dependency baselines, complexity rules or
  coverage floors. Run focused `WebviewRouterTest`/`LinkTest` and webview
  Vitest (`packages/webview`) first; then run `pnpm -r build` (required before
  plugin packaging and JCEF e2e so the updated webview bundle is embedded) and
  `./gradlew test koverVerify buildPlugin` (JetBrains coverage: 90% line, 80%
  branch), plus webview typecheck and coverage gates. Run
  `./gradlew test -Pe2e` with a supported JCEF runtime and a display.
- Run `pnpm check:layers`, `pnpm check:boundaries`, `pnpm check:cycles`,
  `pnpm check:tsrefs`, `pnpm check:functions`, and `pnpm check:docs`. Update
  `docs/ai_docs/ARCHITECTURE_NOW.md` in the implementation commit, including
  the JetBrains host entry and the VS Code dispatcher comparison. Keep as-built
  docs unchanged until the implementation lands.
- On PyCharm, use a test workspace with a provider fixture that guarantees a
  refresh question. Leave the question pending while opening a text editor and
  a Markdown preview and switching JCEF tool windows. Answer **Skip all** and
  verify the refresh completes (skip any subsequent changes), then exercise
  **Tools > Restart Stewart Sidecar** while a second question is pending. Record
  IDE/JBR version, pass/fail, and any unavailable validation; a build is not a
  substitute for this check.
- No config migration or feature flag. If the packaged build regresses,
  reinstall the previous plugin artifact. Until the fix ships, avoid triggering
  Refresh Agents in the affected build.

## Alternatives rejected

- **Offload only `models.refresh`:** leaves other long calls and synchronous
  control writes on the JCEF callback.
- **One worker for everything:** an answer sits behind the refresh waiting
  for that answer.
- **Run all routes concurrently:** loses ordering around config, history and
  setup changes. A fully future-based ordinary chain would still need the same
  ordering and lifetime rules, and is not required to fix this incident.
