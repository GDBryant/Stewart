// Public surface of @stewart/tools. Only this file is importable from outside.
export {
  ToolRegistry, checkReadOnlyCommand, roleIsReadOnly, outcomeMessage, validateArgs, UNCERTAIN_PREFIX, NOT_ANSWERED_CANCELLED,
} from "./types.js";
export type { Tool, ToolExecCtx, ToolProvider, ToolOutcome } from "./types.js";
export { TOOL_ALIASES, type ToolAlias } from "./aliases.js";
export { projectTools } from "./builtins.js";
export type { ProjectToolsDeps } from "./builtins.js";
export { ListCodeFiles } from "./fsRead.js";
export { HealthBatches } from "./healthBatches.js";
export { CodeMetrics } from "./codeMetrics.js";
export { applyUnifiedPatch } from "./fsWrite.js";
export type { ImageGenerator } from "./media.js";
export { decide, actionOf, type Action, type Decision } from "./policy.js";
export { deniedDirReason } from "./projectPaths.js";
export { ProjectPaths, MAX_FIND_RESULTS, MAX_SEARCH_RESULTS, MAX_FILE_BYTES, MAX_COMMAND_OUTPUT } from "./projectPaths.js";
