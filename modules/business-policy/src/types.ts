import type { ChatMessage } from "@stewart/kernel";

export const RULE_IDS = ["passwords", "privacy"] as const;
export type RuleId = (typeof RULE_IDS)[number];

/** A content rule: pure text scan. Returns short kind labels, never the matched text. */
export interface Rule {
  id: RuleId;
  /** One line shown in settings: what the rule blocks. */
  describe: string;
  scan(text: string): string[];
}

export type Where = "system" | "user" | "tool" | "assistant";

export interface Violation {
  rule: RuleId;
  where: Where;
  msgIndex: number;
  /** Kind of match (e.g. "private key block"); never the matched text. */
  hint: string;
}

export type TextFormat = "env" | "yaml" | "json" | "properties" | "ini" | "source" | "unknown";

export type SanitizedText =
  | { status: "clean"; text: string; kinds: [] }
  | { status: "redacted"; text: string; count: number; kinds: string[] }
  | { status: "uninspectable"; reason: string };

export type CallInspection =
  | { status: "clean" }
  | { status: "hit"; reason: string; kinds: string[] }
  | { status: "uninspectable"; reason: string };

export interface Outbound {
  /** Projected copy: password lines redacted, tool results with violations withheld, hitting call pairs omitted. */
  messages: ChatMessage[];
  /** Password-bearing lines replaced in `messages`. */
  redacted: Violation[];
  /** Call refusals use `where: "tool"`; system/user/assistant records block the request. */
  blocked: Violation[];
  /** Tool results replaced in `messages`. */
  withheld: Violation[];
}
