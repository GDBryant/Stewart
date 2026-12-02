import { isMap, isSeq, parseDocument, type Document, type YAMLMap } from "yaml";

export type CtxEdit = { kind: "set"; yaml: string } | { kind: "error"; error: string };

function channelNode(doc: Document, channelId: string): YAMLMap | undefined {
  const items = doc.get("items");
  if (!isSeq(items)) return undefined;
  return items.items.find((i): i is YAMLMap => isMap(i) && i.get("id") === channelId);
}

/** `modelCaps[model].contextTokens` exactly as written in the raw channels.yaml (the user's own value), or undefined. */
export function readChannelContext(yaml: string | undefined, channelId: string, model: string): number | undefined {
  if (!yaml) return undefined;
  const doc = parseDocument(yaml);
  if (doc.errors.length) return undefined;
  const v = channelNode(doc, channelId)?.getIn(["modelCaps", model, "contextTokens"]);
  return typeof v === "number" && v > 0 ? v : undefined;
}

/** Drop emptied `modelCaps[model]` then `modelCaps` so a clear leaves no vestiges. */
function prune(ch: YAMLMap, model: string): void {
  const caps = ch.getIn(["modelCaps", model]);
  if (isMap(caps) && caps.items.length === 0) ch.deleteIn(["modelCaps", model]);
  const map = ch.get("modelCaps");
  if (isMap(map) && map.items.length === 0) ch.delete("modelCaps");
}

/**
 * Set (`tokens`) or clear (`null`) `modelCaps[model].contextTokens` on one channel in the raw
 * channels.yaml text, editing the parsed document in place so comments, ordering and unrelated
 * keys survive. Any parse/shape problem is a typed error, never a rewrite.
 */
export function editChannelContext(yaml: string | undefined, channelId: string, model: string, tokens: number | null): CtxEdit {
  if (!yaml) return { kind: "error", error: "channels.yaml is not loaded" };
  const doc = parseDocument(yaml);
  if (doc.errors.length) return { kind: "error", error: "channels.yaml could not be read" };
  if (!isSeq(doc.get("items"))) return { kind: "error", error: "channels.yaml has no items" };
  const ch = channelNode(doc, channelId);
  if (!ch) return { kind: "error", error: `channel '${channelId}' not found in channels.yaml` };
  if (tokens === null) {
    ch.deleteIn(["modelCaps", model, "contextTokens"]);
    prune(ch, model);
  } else {
    ch.setIn(["modelCaps", model, "contextTokens"], tokens);
  }
  return { kind: "set", yaml: doc.toString() };
}
