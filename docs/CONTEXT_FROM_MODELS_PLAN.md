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
