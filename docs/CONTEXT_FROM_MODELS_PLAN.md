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

## M5 — refactor review: "seam split" proposed, dropped (2026-12-06)

Reviewed a proposal to (a) split `PriceEntry` at the `ManagedChannel`/`priceCache` seams so only the wire parse carries `contextTokens`, and (b) rename `parsePriceEntry`. Aggressive interrogation (interrogator role) verdict: **drop the split, keep the unified type as built in M2; fix one real bug it exposed.**

**Why the split fails:**

1. **It regresses M3's `live` source label** — `ctxInfo` (`webview/src/agentExtra.tsx:52-53`) reads `probe.catalog.contextTokens`; a price-only `catalogFor` output makes the `live` tier unreachable, and `packages/core/test/channelPricing.test.ts:45-52` asserts exactly that field.
2. **It doubles the `/models` fetch** — a separate window cache at the core has to refetch at attach/reload unless the split is done inside `ManagedChannel.priceList`, which then stops being a pass-through.
3. **It violates the docs hard rule** without a plan step — `ARCHITECTURE_NOW.md:150` and this file's M2 describe the unified `PriceEntry` at all three seams.

**The bug the review exposed (to fix):** `parsePriceEntry` emits context-only entries as `{inPerMTok: 0, outPerMTok: 0, contextTokens}` (`channels/src/openai.ts`, asserted in `test/pricing.test.ts` "keeps contextTokens even when the entry has a window but no pricing"). `0` means **free** downstream, so a model whose pricing is *unknown* is treated as free. Verified consumers (second review, 2026-12-08):

1. `billingFor` (`setup/src/modelSync.ts:94`, `webview/src/wizardApply.ts:4`) → `billing: "free"` via wizard Apply, Refresh Agents "Add all" (`handlers/models.ts` `mintFor` → `mintAgent`).
2. **Assignment ranking** — `setup/src/recommend.ts:164` copies the `{0,0}` price and `assign.ts:108` (`price?.inPerMTok === 0` → cost tier 0): context-only models rank as the *cheapest* candidates. (Missed in the first review.)
3. **`catalogFor` shadowing** — `util.ts:123` returns `{...live, source:"live"}` whenever an entry exists, so a context-only live entry hides a price the static catalog knows (after the fix this would turn "priced" into "unmetered").
4. `resolvePrice` (`models/src/profile.ts:47`) has the same `{0,0}`/shadowing flaw (violates its own "unknown stays undefined, never 0"). Latent: no caller passes `live` today (all `resolveModelProfile` calls omit it), but fix it so the type stays honest.

**Fix (the M5 change)** — keep one fetch, one `PriceEntry`, one `priceCache`:

- **Type:** `PriceEntry.inPerMTok?`/`outPerMTok?` become optional (decided; no "or omit"). `PriceMap` (`profile.ts:11`) becomes an alias of `PriceEntry` record so the two cannot drift. Run `pnpm -r typecheck` and fix every consumer it flags (authoritative list; the four above are the known behavioral ones).
- **Parse:** context-only entry → `{ contextTokens }` only, no price fields. Rename `parsePriceEntry` → `parseModelsEntry` (file-local); update its "zero prices" comment. Do not rename `priceCache`.
- **`catalogFor`:** merge, don't shadow — window from live; price from live when `inPerMTok` is defined, else from the static catalog; `source: "live"` only when live supplied the price (window-only live keeps `source` of the price tier, so M3's `ctxInfo` still reads `catalog.contextTokens`).
- **`resolvePrice`:** guard on `live?.[model]?.inPerMTok !== undefined`, else fall through to catalog.
- **`recommend.ts`:** set `c.price` only when `info.inPerMTok !== undefined`; still fold `contextTokens`. `billingFor` needs no change (undefined → unmetered).

**Tests:** `pricing.test.ts` (context-only entry has no price fields); `channelPricing.test.ts` (probe `catalog` for a context-only model has no `inPerMTok: 0`; catalog price still applies beneath a live window; live price wins when present); `profile.test.ts` (context-only live → no price, catalog price applies); `recommend`/`assign` (context-only is not cost tier 0); wizard/`mintAgent` classify it `unmetered`.

**Docs (same commit):** `ARCHITECTURE_NOW.md` §3a pricing line (unpriced live entry ⇒ unmetered, catalog price still applies, not free) + `PROGRESS.md` note.

**Accepted gap:** agents already minted `billing: "free"` from an unknown-price model stay so — Refresh Agents does not re-mint existing agents. No reconcile step in M5; users can edit `billing` in Settings. (Revisit if any AIF-style channel is affected: check `agents.yaml` for `free` agents on channels without a `pricing` field.)

**Not changed:** the unified type stays (split dropped above). `probeCaps` remains window-free. Run-path windows still arrive via `fillWindows`. Precedence (user > probe > live > catalog) is untouched.
