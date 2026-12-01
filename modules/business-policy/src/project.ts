import type { ChatMessage, ToolCall } from "@stewart/kernel";
import { inspectCall, sanitizeText } from "./sanitize.js";
import type { Violation } from "./types.js";

export const OMITTED_CALL_NOTE = "[Stewart: tool call omitted by business policy]";
const UNINSPECTABLE_HINT = "payload could not be inspected";
const REFUSED_HINT = "secret-bearing tool call";

export interface PasswordProjection {
  messages: ChatMessage[];
  redacted: Violation[];
  blocked: Violation[];
  withheld: Violation[];
}

type Msg = ChatMessage;
type Assistant = Extract<Msg, { role: "assistant" }>;

function violation(where: Violation["where"], msgIndex: number, hint: string): Violation {
  return { rule: "passwords", where, msgIndex, hint };
}

function redactedContent(m: Msg, i: number, text: string, out: PasswordProjection): string {
  const s = sanitizeText(text);
  if (s.status === "clean") return text;
  if (s.status === "uninspectable") {
    if (m.role === "tool") out.withheld.push(violation("tool", i, UNINSPECTABLE_HINT));
    else out.blocked.push(violation(m.role, i, UNINSPECTABLE_HINT));
    return m.role === "tool" ? "[output withheld by business policy: passwords]" : "[message withheld by business policy: passwords]";
  }
  for (const kind of s.kinds) out.redacted.push(violation(m.role, i, kind));
  return s.text;
}

function appendNote(content: string): string {
  return content.trim() ? `${content}\n${OMITTED_CALL_NOTE}` : OMITTED_CALL_NOTE;
}

function inspectCalls(m: Assistant, i: number, out: PasswordProjection): { calls: ToolCall[]; omitted: string[] } {
  const calls: ToolCall[] = [];
  const omitted: string[] = [];
  for (const call of m.toolCalls ?? []) {
    const r = inspectCall(call.arguments);
    if (r.status === "clean") calls.push(call);
    else {
      omitted.push(call.id);
      out.blocked.push(violation("tool", i, r.status === "hit" ? REFUSED_HINT : UNINSPECTABLE_HINT));
    }
  }
  return { calls, omitted };
}

function projectAssistant(m: Assistant, i: number, out: PasswordProjection): { msg: Assistant; omitted: string[] } {
  const content = redactedContent(m, i, m.content, out);
  const { calls, omitted } = inspectCalls(m, i, out);
  const text = omitted.length ? appendNote(content) : content;
  return { msg: { ...m, content: text, toolCalls: calls.length ? calls : undefined }, omitted };
}

function projectTool(m: Extract<Msg, { role: "tool" }>, i: number, out: PasswordProjection): Msg {
  const content = redactedContent(m, i, m.content, out);
  return content === m.content ? m : { ...m, content };
}

function projectPlain(m: Msg, i: number, out: PasswordProjection): Msg {
  const content = redactedContent(m, i, m.content, out);
  return (content === m.content ? m : { ...m, content }) as Msg;
}

interface Omission {
  batch: number;
  id: string;
  used: boolean;
}

function takeOmission(omissions: Omission[], batch: number, id: string): boolean {
  const hit = omissions.find((o) => !o.used && o.batch === batch && o.id === id);
  if (!hit) return false;
  hit.used = true;
  return true;
}

/** Password-only canonical projection: line redaction, uninspectable withholding/blocking and hitting call-pair omission. */
export function projectPasswords(messages: Msg[]): PasswordProjection {
  const out: PasswordProjection = { messages: [], redacted: [], blocked: [], withheld: [] };
  const omissions: Omission[] = [];
  let batch = -1;
  messages.forEach((m, i) => {
    if (m.role === "assistant") {
      batch++;
      const p = projectAssistant(m, i, out);
      omissions.push(...p.omitted.map((id) => ({ batch, id, used: false })));
      out.messages.push(p.msg);
    } else if (m.role === "tool") {
      if (!takeOmission(omissions, batch, m.toolCallId)) out.messages.push(projectTool(m, i, out));
    } else {
      batch = -1;
      out.messages.push(projectPlain(m, i, out));
    }
  });
  return out;
}
