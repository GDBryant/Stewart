// Public surface of @stewart/channels. Only this file is importable from outside.
export { ChannelError, BusinessPolicyError } from "./types.js";
export { isTransientError, FIRST_TOKEN_TIMEOUT } from "./transient.js";
export type { ChatEvent, ChatRequest, ChannelConfig, ChannelAdapter, ChannelDeps, PriceEntry } from "./types.js";
export { ManagedChannel, ChannelRegistry } from "./registry.js";
export { OllamaAdapter, extractError, estimatePromptTokens, autoNumCtx } from "./ollama.js";
export { OpenAICompatAdapter } from "./openai.js";
export { ClaudeCliAdapter, claudeChildEnv } from "./claude/adapter.js";
export type { ClaudeDeps, ClaudeLoginState } from "./claude/adapter.js";
export { nodeSpawn, makeTempDir, classify, writeTempFile, rmDir } from "./claude/nodeSpawn.js";
export type { SpawnedProc, SpawnFn, SpawnOpts, SpawnedResult } from "./claude/nodeSpawn.js";
export { ChannelService } from "./service.js";
export { rulesFor } from "./service.js";
export type { ChannelHealth, ChannelServiceDeps, ChannelSpec, SecurityFlags } from "./service.js";
