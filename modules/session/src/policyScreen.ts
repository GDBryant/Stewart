import { BusinessPolicyError, type ManagedChannel } from "@stewart/channels";
import { applyOutbound, sanitizeText, type Violation } from "@stewart/business-policy";
import type { ChatMessage } from "@stewart/kernel";
import type { EngineEvent } from "@stewart/engines";

type Notice = Extract<EngineEvent, { kind: "policy.notice" }>;

function notice(channel: string, action: Notice["action"], v: Violation): Notice {
  return { kind: "policy.notice", channel, rule: v.rule, action, where: v.where, msgIndex: v.msgIndex };
}

function notices(channel: string, out: ReturnType<typeof applyOutbound>): Notice[] {
  return [
    ...out.redacted.map((v) => notice(channel, "redacted", v)),
    ...out.withheld.map((v) => notice(channel, "withheld", v)),
    ...out.blocked.map((v) => notice(channel, "blocked", v)),
  ];
}

function sameMessages(a: ChatMessage[], b: ChatMessage[]): boolean {
  return a.length === b.length && a.every((m, i) => m === b[i]);
}

/** Apply the attempt channel's password rule to the canonical transcript in place; emits only when content changes. */
export function screenCanonical(transcript: ChatMessage[], channel: ManagedChannel): Notice[] {
  if (!channel.policyRules.includes("passwords")) return [];
  const out = applyOutbound(transcript, ["passwords"]);
  if (sameMessages(transcript, out.messages)) return [];
  transcript.splice(0, transcript.length, ...out.messages);
  return notices(channel.cfg.id, out);
}

/** Sanitize non-transcript prompt text under the active channel policy. */
export function screenSystemText(system: string, channel: ManagedChannel): { system: string; events: Notice[]; error?: string } {
  if (!channel.policyRules.includes("passwords")) return { system, events: [] };
  const out = sanitizeText(system);
  if (out.status === "clean") return { system, events: [] };
  if (out.status === "uninspectable") {
    const v: Violation = { rule: "passwords", where: "system", msgIndex: 0, hint: "payload could not be inspected" };
    const event = notice(channel.cfg.id, "blocked", v);
    return { system: "[message withheld by business policy: passwords]", events: [event], error: new BusinessPolicyError(channel.cfg.id, [v]).message };
  }
  const safe = out.text;
  return { system: safe, events: [{ kind: "policy.notice", channel: channel.cfg.id, rule: "passwords", action: "redacted", where: "system", msgIndex: 0 }] };
}
