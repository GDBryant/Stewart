# @stewart/toolcall-format

- Purpose: Parse tool-call text shapes (tag/fence/bare-JSON) into executable calls for malformed-reply recovery
- Surface: `src/api.ts`
- Owns: `shimParser.ts` (tag/JSON scanning, TC-* error codes), `tagParsers.ts`, `callAttr.ts`, `jsonRepair.ts`, `repairNative.ts`
- Depends on: `@stewart/kernel` (lower layers only; `scripts/layers.json`)
- Fake it: Pure; table tests with verbatim fixtures (see `test/`)
