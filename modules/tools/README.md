# @stewart/tools

- Purpose: Tool registry, built-in tools by group, role guards, lease wrapper
- Surface: `src/api.ts`
- Owns: `types.ts` (`Tool`, `ToolRegistry` incl. `for(role)` guard (fencing `writeTarget`-resolved write paths), outcomes), `policy.ts` (`decide`: the one role policy — normalised write path, denied dirs, read-only role, `writePaths`, read-only command allow-list), `toolBase.ts`, `fsRead.ts`/`fsSearch.ts`/`textScan.ts` (request-scoped `projectText` file/label projection)/`fsWrite.ts`/`process.ts`/`media.ts`, `codeMetrics.ts`, `healthBatches.ts`, `aliases.ts`, `builtins.ts` (`projectTools`), `projectPaths.ts` (read fence: workspace-relative resolution, denied dirs, `readRoots`)
- Depends on: `@stewart/code-health`, `@stewart/config`, `@stewart/context`, `@stewart/kernel`, `@stewart/permissions` (lower layers only; `scripts/layers.json`); `@stewart/roles-skills` is test-only (devDependency)
- Fake it: Register stub `Tool` objects in a `ToolRegistry`; run built-ins against `fakeHost()`
