# Get context size from `/models` for openai-compatible channels

## Problem

OpenAI-compatible channels (AI Factory, OpenRouter, etc.) fall back to `DEFAULT_CAPS.contextTokens = 32768` for every model because nothing reads a live context window. The providers' `/models` endpoint already returns `context_length` per model entry, but `priceList()` only extracts `pricing.{prompt,completion}` — the `context_length` in that same response is ignored.

## Approach

Widen the shared `/models` parse in `openai.ts` to capture `context_length` and thread it into the per-model caps map. No new write path: user-edited values flow through the existing `modelCaps`/`capsFor` layer.

### 1. `modules/channels/src/openai.ts`

- **`priceList()`** (`:95-108`): while iterating each `/models` entry, also read `context_length` (OpenRouter field) and put it on the returned record: `{ inPerMTok, outPerMTok, contextTokens }`. Keep the existing filter (`id` + at least one positive price) so an entry with a context but no price stays priced-less; add the same entry to the map when it has a context even if prices are absent, so context survives when pricing is unavailable. Return shape widens from `{ inPerMTok, outPerMTok }` to include optional `contextTokens?`.
- **`probeCaps()`** (`:110-`): unchanged — it does not return context; leave as-is.

### 2. `modules/catalog/src/catalog.ts`

- `ModelInfo.contextTokens?` already optional (`:9`). Widening is type-safe.

### 3. `packages/core/src/handlers/util.ts` — `catalogFor()`

- `catalogFor()` already reads `ch.priceList()` into `core.priceCache` and returns `{ ...live, source: "live" }` (or a catalog lookup). No change needed there — the widened `priceList()` output flows straight into the returned `ModelInfo`. Verify the merge in `mergeQualified`/`applyProbes` preserves `contextTokens` (it should, since it spreads the info object).

### 4. Tests

- `modules/channels/test/pricing.test.ts`: add cases where `/models` entries carry `context_length` (expect `contextTokens` on the returned map) and where only one side has pricing + the other has context (context still captured).
- `packages/core/test/channelPricing.test.ts`: add a case where the fake adapter's `priceList()` returns `contextTokens` and confirm `catalogFor()` surfaces it on `ModelInfo` with `source: "live"`.

### 5. User-editable context values (existing path, confirm/surface)

- Context caps are already user-editable via the channel's `modelCaps[model].contextTokens` config. `capsFor()` (`@stewart/models/caps.ts`) merges user `modelCaps` over the live/`DEFAULT` value — a user-set `contextTokens` wins over the probed value (config > probe).
- UI: `packages/webview/src/agentExtra.tsx:66` already renders `modelCaps[model]` as `staticCaps` in the per-model card. There is no edit UI today; the value is set through the channel config. This is the intended surface — the plan does not add a new editor, but the card should show the *source* (live-probed vs config-set) so users know which won. If a UI editor is wanted, add a number field to the model card bound to `modelCaps[model].contextTokens`; out of scope for this change but noted.

## Verify

- `pnpm check:boundaries` (raw `context_length` reads forbidden — reads go through the adapter).
- `pnpm -r test` on `channels` + `core`.
- `pnpm check:docs` (ARCHITECTURE_NOW must note the widened `/models` parse once merged).

## M2 — review gaps found and fixed (2026-12-02)

Critical review of the M1 commit found the window stopped at the `/models` parse:

1. **Type seams still dropped it** — `ChannelAdapter.priceList`, `ManagedChannel.priceList` and the core `priceCache` were typed without `contextTokens`, so the widened record only survived at runtime. Fixed with a shared `PriceEntry` type in `channels/types.ts` used at all three seams (exported from `@stewart/channels`).
2. **`profileFromChannel` ignored `live` for the window** — the `PriceMap` arg was only used for price. Fixed: window precedence is now `numCtx` > user `contextTokens` > live > catalog.
3. **The run path never saw the live window** — execution resolves caps from `modelCaps` only. Fixed without a new write path: `handleChannelProbe` folds the live window into the cached probe caps (`withLiveContext`, skipped when the user's config has a value), and the existing `applyProbes` merge carries it to every run path (compaction window, refusal, divert ranking, qualification).
4. **No user edit UI** (plan §5 noted it as out of scope; user requested it). Built: the agent row's `Nk` button (title shows the winning source) opens an inline editor — Save writes `modelCaps[model].contextTokens` into `channels.yaml` via the raw file (`webview/src/ctxEdit.ts`), Clear removes it and prunes emptied objects.

Tests: `modules/models/test/profile.test.ts` (precedence incl. live-beats-catalog, user-beats-live, numCtx-beats-all, live-without-window → catalog), `packages/core/test/channelPricing.test.ts` (probe folds live window into cached caps and config `modelCaps`; user-set value wins; no window invented), `packages/webview/test/agentCtx.test.tsx` (source display, save, clear, pruning, validation, missing-file error).

## M3 — review fixes (2026-12-02)

1. **Source label** — the summary's `modelCaps` is already probe/live/catalog-merged, so the UI read "config" for any value. `ctxInfo` now takes the user's value from the raw `channels.yaml` (`readChannelContext`); a core-merged value is labelled `resolved`.
2. **Window without a probe** — the fold moved from `handleChannelProbe` into `applyProbes` (`fillWindows`), and `Core.primeWindows` (`CoreDeps.liveWindows`, on in sidecar + VS Code) fetches `/models` at attach/reload, so a restart no longer falls back to 32k.
3. **Catalog window on the run path** — `fillWindows` falls back to the catalog window (skipped for ollama); a late live value may replace a catalog-filled one, never a user/probe value.
4. **Editor** — `editChannelContext` edits the yaml `Document` in place (comments/other keys kept).
5. **Default** — one named `DEFAULT_CONTEXT` in the webview (can't import `@stewart/models` without bundling the catalog).

§5's "no edit UI" is superseded by M2/M3.

## M4 — window when `/models` reports none (2026-12-02)

AI Factory's `/models` returns no `context_length`, so M1/M2's live window is absent there (AIF windows in `channels.yaml` are hand-set). New fallback: `OpenAICompatAdapter.probeContextWindow` sends one oversized no-tool prompt (~352k `hi ` filler, `max_tokens: 1`); a vLLM-style 400 names the limit ("maximum context length is N tokens") and that is the declared window. An *accepted* prompt proves nothing (no limit within reach), so no window is returned and the existing live/catalog fallbacks apply. The filler is deliberately ≤352k: a rejected oversized prompt bills nothing while an accepted one is priced normally (~$0.38 at AIF), and windows above ~352k stay user-configured. `handleChannelProbe` (`withLiveWindow`) runs it only when the tool probe and the user's `modelCaps` left the window unset, and never lets it fail the probe. Measured on AIF: qwen3-8-27b declares 262144 (captured), glm-5-3-flash declares 1000000 (at ≥1.28M prompt; the 352k probe returns undefined for it by design, user config keeps it).

