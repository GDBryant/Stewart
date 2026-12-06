# @stewart/models

- Purpose: One merge of caps/probe/bench/catalog/price into a `ModelProfile`
- Surface: `src/api.ts`
- Owns: `caps.ts` (`ModelCaps`, `ModelPerf`, `ToolsMode`, `DEFAULT_CAPS`, `isCosting`, `userCaps`/`capsFor` — the only way other modules read per-model caps, and `mergeCapsRecord` — the only way they update a record in place: probe fills gaps, recorded value wins, `qualified` always preserved), `profile.ts` (`ModelProfile`, `resolveModelProfile`, `profileFromChannel`, `mergeProbeCaps`)
- Depends on: `@stewart/catalog` (lower layers only; `scripts/layers.json`)
- Fake it: Pure; build a `ModelProfile` literal in tests
