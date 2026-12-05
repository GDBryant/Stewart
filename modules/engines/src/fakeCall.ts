import { TOOL_ALIASES } from "@stewart/tools";

/** Hallucinated tool names observed in the wild (models inventing names). A growing list, not a guarantee. */
const KNOWN_MISNAMES = ["RunCommand"];

/** Replies longer than this are prose, not a mis-emitted tool call. */
export const MAX_FAKE_CALL_CHARS = 2000;

export type FakeCallHit = { name: string; matched: string } | undefined;

function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Detect a tool call the model emitted as plain text: a known name (registry name,
 * foreign alias, or known misname) followed by at most 4 quote/backslash/whitespace
 * chars and then `{` or `(`, in short content. Case-insensitive; the name must not
 * be preceded by a word character. The earliest match in the content wins; on a
 * tie the longest name wins. Returns the canonical name and the matched substring.
 */
export function findFakeCall(content: string, toolNames: string[]): FakeCallHit {
  if (!content || content.length > MAX_FAKE_CALL_CHARS) return undefined;
  const names = [...new Set([...toolNames, ...Object.keys(TOOL_ALIASES), ...KNOWN_MISNAMES])].sort((a, b) => b.length - a.length);
  let best: { name: string; matched: string; index: number } | undefined;
  for (const name of names) {
    // Gap class in the regex source: ["'\\\s] (double-quote, single-quote, backslash, whitespace).
    const re = new RegExp(`(?<![A-Za-z0-9_])${escapeName(name)}["'\\\\\\s]{0,4}[{(]`, "i");
    const m = re.exec(content);
    if (m && (!best || m.index < best.index)) best = { name, matched: m[0], index: m.index };
  }
  return best ? { name: best.name, matched: best.matched } : undefined;
}
