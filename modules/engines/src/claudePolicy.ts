import type { ChatMessage } from "@stewart/kernel";
import { applyOutbound, sanitizeText } from "@stewart/business-policy";
import { BusinessPolicyError } from "@stewart/channels";
import { unseenRange } from "./claudeLines.js";
import { noticesOf, redactBlocked } from "./policyNotice.js";
import type { EngineEvent, EngineTurn } from "./types.js";

export interface Screened {
  /** Transcript copy with withheld tool results replaced (same indexes as the original). */
  turn: EngineTurn;
  events: EngineEvent[];
}

/**
 * Business policy for what Stewart writes to the CLI: the system prompt, the recap of messages the CLI has not seen,
 * and the user line. Older messages were already sent. A hit in a non-tool message throws BusinessPolicyError (and the
 * offending persisted user/assistant message is redacted); tool-result excerpts are replaced in the copy.
 */
export function screenTurn(turn: EngineTurn): Screened {
  const rules = [...turn.channel.policyRules];
  if (!rules.length) return { turn, events: [] };
  const sent: ChatMessage[] = [{ role: "system", content: turn.system }, ...turn.transcript];
  const { from } = unseenRange(turn);
  const out = applyOutbound(sent, rules);
  const live = (v: { msgIndex: number }) => v.msgIndex === 0 || v.msgIndex - 1 >= from;
  const blocked = out.blocked.filter((v) => live(v) && v.where !== "tool");
  const channel = turn.channel.cfg.id;
  if (blocked.length) {
    redactBlocked(turn.transcript, blocked);
    throw new BusinessPolicyError(channel, blocked);
  }
  const withheld = out.withheld.filter(live);
  const redacted = out.redacted.filter(live);
  return { turn: { ...turn, transcript: out.messages.slice(1) }, events: [...noticesOf(channel, "redacted", redacted), ...noticesOf(channel, "withheld", withheld)] };
}

/** State key of the stamp marking the CLI context as screened under `passwords` (bound to CLI session + channel). */
const STAMP = "cliPasswords";

interface PasswordsStamp {
  session: string;
  channel: string;
}

const passwordsOn = (turn: EngineTurn): boolean => turn.channel.policyRules.includes("passwords");

/** Forget the CLI session, what it saw, and its passwords stamp (all three together). */
export function dropCliContext(state: Record<string, unknown>): void {
  delete state.cliSessionId;
  delete state.cliSeen;
  delete state[STAMP];
}

/**
 * With `passwords` on, a CLI context without a stamp for this session and channel is unscreened: drop it so the attempt
 * starts a fresh CLI session with a recap of the sanitized transcript. With the rule off the stamp is no longer trusted.
 */
export function trustCliContext(turn: EngineTurn): void {
  if (!passwordsOn(turn)) {
    delete turn.state[STAMP];
    return;
  }
  const s = turn.state[STAMP] as Partial<PasswordsStamp> | undefined;
  if (s?.session !== undefined && s.session === turn.state.cliSessionId && s.channel === turn.channel.cfg.id) return;
  dropCliContext(turn.state);
}

/** Bind the stamp to the CLI session the init event reported (only while `passwords` is on). */
export function stampCliSession(turn: EngineTurn, session: string): void {
  if (passwordsOn(turn)) turn.state[STAMP] = { session, channel: turn.channel.cfg.id } satisfies PasswordsStamp;
  else delete turn.state[STAMP];
}

export function policyOn(turn: EngineTurn): boolean {
  return turn.channel.policyRules.includes("passwords");
}

export function safeText(turn: EngineTurn, text: string): string {
  if (!policyOn(turn)) return text;
  const out = sanitizeText(text);
  return out.status === "uninspectable" ? "[output withheld by business policy: passwords]" : out.text;
}

export function refusedCallNotice(turn: EngineTurn): EngineEvent {
  return { kind: "policy.notice", channel: turn.channel.cfg.id, rule: "passwords", action: "blocked", where: "tool", msgIndex: turn.transcript.length + 1 };
}
