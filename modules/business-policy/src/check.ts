import type { ChatMessage } from "@stewart/kernel";
import { RULES } from "./rules.js";
import { projectPasswords } from "./project.js";
import type { Outbound, RuleId, Violation, Where } from "./types.js";

/** Text parts of one message: content plus assistant tool-call arguments. */
function textOf(m: ChatMessage): string {
  if (m.role !== "assistant" || !m.toolCalls?.length) return m.content;
  return [m.content, ...m.toolCalls.map((c) => JSON.stringify(c.arguments))].join("\n");
}

function scanMessage(m: ChatMessage, msgIndex: number, rules: RuleId[]): Violation[] {
  const text = textOf(m);
  const where: Where = m.role;
  const out: Violation[] = [];
  for (const id of rules) for (const hint of RULES[id].scan(text)) out.push({ rule: id, where, msgIndex, hint });
  return out;
}

/** Violations in the outgoing messages (text only; images are not inspected). Never carries matched text. */
export function checkOutbound(messages: ChatMessage[], rules: RuleId[]): Violation[] {
  if (!rules.length) return [];
  return messages.flatMap((m, i) => scanMessage(m, i, rules));
}

export function withheldMarker(rules: RuleId[]): string {
  return `[output withheld by business policy: ${[...new Set(rules)].join(", ")}]`;
}

function nonPasswordViolations(messages: ChatMessage[], rules: RuleId[]): Violation[] {
  const ids = rules.filter((id) => id !== "passwords");
  return checkOutbound(messages, ids);
}

function privacyProjected(messages: ChatMessage[], vs: Violation[]): ChatMessage[] {
  const toolRules = new Map<number, RuleId[]>();
  for (const v of vs.filter((x) => x.where === "tool")) toolRules.set(v.msgIndex, [...(toolRules.get(v.msgIndex) ?? []), v.rule]);
  return messages.map((m, i) => {
    const rules = toolRules.get(i);
    return m.role === "tool" && rules?.length ? { ...m, content: withheldMarker(rules) } : m;
  });
}

function mergeUnique(a: Violation[], b: Violation[]): Violation[] {
  const seen = new Set<string>();
  return [...a, ...b].filter((v) => {
    const key = `${v.rule}|${v.where}|${v.msgIndex}|${v.hint}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Project outgoing messages. Original text is classified for every enabled rule before any password rendering, so
 * password redaction cannot hide a privacy violation. Password hits redact line-by-line; privacy keeps its existing
 * tool-withhold / other-role-block disposition. Password-bearing structured calls are omitted with their own results.
 */
export function applyOutbound(messages: ChatMessage[], rules: RuleId[]): Outbound {
  if (!rules.length) return { messages, redacted: [], blocked: [], withheld: [] };
  const other = nonPasswordViolations(messages, rules);
  const covered = new Set(other.filter((v) => v.where === "tool").map((v) => v.msgIndex));
  const passwordTool = rules.includes("passwords") ? checkOutbound(messages, ["passwords"]).filter((v) => v.where === "tool" && covered.has(v.msgIndex)) : [];
  const privacyBase = [...passwordTool, ...other];
  const base = rules.includes("privacy") ? privacyProjected(messages, privacyBase) : messages;
  const projected = rules.includes("passwords") ? projectPasswords(base) : { messages: base, redacted: [], blocked: [], withheld: [] };
  return {
    messages: projected.messages,
    redacted: projected.redacted,
    blocked: mergeUnique(other.filter((v) => v.where !== "tool"), projected.blocked),
    withheld: mergeUnique(mergeUnique(passwordTool, other.filter((v) => v.where === "tool")), projected.withheld),
  };
}

/** Human-readable evidence line; no matched text. */
export function describeViolation(v: Violation): string {
  return `${v.rule} in ${v.where} #${v.msgIndex} (${v.hint})`;
}
