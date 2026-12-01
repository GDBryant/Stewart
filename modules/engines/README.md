# @stewart/engines

- Purpose: how an agent runs. `native-loop` runs Stewart's tool loop; `claude-code` supervises the Claude CLI.
- Surface: `src/api.ts` — `nativeLoop`, `claudeCodeEngine`, `engineFor`, `startMcp`, `mcpConfigArg`, `runFunction`, `Engine`, `EngineTurn`, `EngineEvent`, `WriteRecord`, `ClaudeCodeDeps`, `CompleteRequest`, `CompleteResult`, `McpHandle`, `FunctionRequest`, `FunctionResult`.
- Owns: the model↔tool turn loop (`nativeLoop.ts` orchestrates; `nativeModel.ts`, `nativeToolExec.ts`, `nativeBudget.ts` hold model, tool and budget steps): stream text/reasoning/usage, validate + gate + execute tool calls, append assistant/tool messages to the transcript, emit `write` records for WriteFile/EditFile/ApplyPatch. Claude CLI supervision (`claudeCode.ts`), function calls (`functionRun.ts`), and the in-process MCP server (`mcp.ts`).
- Depends on: `@stewart/kernel`, `@stewart/config`, `@stewart/channels`, `@stewart/permissions`, `@stewart/tools`.
- Fake it: `ManagedChannel` over a scripted `ChannelAdapter` (see test) + stub `Tool`s in a `ToolRegistry`.
