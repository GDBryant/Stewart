import type { ChannelAdapter, ChannelConfig, ChannelDeps, ChatEvent, ChatRequest, PriceEntry } from "./types.js";
import { ChannelError } from "./types.js";
import { probeReasoningControl, reasoningBody, reasoningField, suggestReasoningField } from "./openaiReasoning.js";
import { firstTokenDeadline } from "./transient.js";
import { postForStream, sseData, StreamAccumulator, type WireDelta } from "./stream.js";

function url(cfg: ChannelConfig, path: string): string {
  // Join without doubling /v1 style suffixes.
  const base = (cfg.baseUrl ?? "").replace(/\/+$/, "");
  return base + path;
}

type Delta = {
  content?: string;
  reasoning_content?: string;
  tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
};

type OpenAIChunk = {
  choices?: { delta?: Delta; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
};

function toOpenAIMessages(req: ChatRequest) {
  return req.messages.map((m) => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant") {
      return { role: "assistant", content: m.content || null, tool_calls: m.toolCalls?.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) };
    }
    if (m.images?.length) {
      return { role: m.role, content: [{ type: "text", text: m.content }, ...m.images.map((b64) => ({ type: "image_url", image_url: { url: b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}` } }))] };
    }
    return { role: m.role, content: m.content };
  });
}

/** Decode one SSE chunk into normalized wire deltas. */
function openAiDeltas(j: OpenAIChunk): WireDelta[] {
  const out: WireDelta[] = [];
  const d = j.choices?.[0]?.delta;
  if (d?.reasoning_content) out.push({ t: "reasoning", text: d.reasoning_content });
  if (d?.content) out.push({ t: "text", text: d.content });
  if (d?.tool_calls) {
    for (const tc of d.tool_calls) {
      out.push({ t: "tool_fragment", index: tc.index, id: tc.id, name: tc.function?.name, args: tc.function?.arguments });
    }
  }
  if (j.choices?.[0]?.finish_reason === "length") out.push({ t: "truncated" });
  if (j.usage) {
    out.push({
      t: "usage",
      usage: { in: j.usage.prompt_tokens ?? 0, out: j.usage.completion_tokens ?? 0 },
      costUsd: typeof j.usage.cost === "number" ? j.usage.cost : undefined,
    });
  }
  return out;
}

function chatBody(cfg: ChannelConfig, req: ChatRequest): string {
  const tools = req.tools?.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  return JSON.stringify({
    model: req.model,
    messages: toOpenAIMessages(req),
    tools: tools?.length ? tools : undefined,
    stream: true,
    stream_options: { include_usage: true },
    temperature: req.temperature,
    ...reasoningBody(cfg, req),
    response_format:
      req.responseSchema !== undefined ? { type: "json_schema", json_schema: { name: "reply", schema: req.responseSchema } } : undefined,
  });
}

/** One /models entry parsed to a price record, or undefined when it carries no price and no window. */
function parseModelsEntry(m: { pricing?: { prompt?: string; completion?: string }; context_length?: number }): PriceEntry | undefined {
  const pin = Number(m.pricing?.prompt);
  const pout = Number(m.pricing?.completion);
  const ctx = Number(m.context_length);
  const hasCtx = Number.isFinite(ctx) && ctx > 0;
  const hasPrice = Number.isFinite(pin) && Number.isFinite(pout) && (pin > 0 || pout > 0);
  if (!hasPrice && !hasCtx) return undefined;
  // Without a positive price the entry keeps only the window: an absent price means unknown,
  // never free (0 is reserved for a provider's real zero price).
  return hasPrice
    ? { inPerMTok: pin * 1e6, outPerMTok: pout * 1e6, ...(hasCtx ? { contextTokens: ctx } : {}) }
    : { contextTokens: ctx };
}

/** OpenAI-compatible channel: SSE streaming, GET /models, dummy-tool capability probe. */
export class OpenAICompatAdapter implements ChannelAdapter {
  readonly type = "openai-compatible";
  constructor(private deps: ChannelDeps) {}

  private headers(cfg: ChannelConfig, secret: string | undefined): Record<string, string> {
    const h: Record<string, string> = { "content-type": "application/json" };
    const key = secret ?? (cfg.apiKey as string | undefined);
    if (key) h.authorization = `Bearer ${key}`;
    return h;
  }

  async listModels(cfg: ChannelConfig, secret: string | undefined): Promise<string[]> {
    const r = await this.deps.fetcher(url(cfg, "/models"), { headers: this.headers(cfg, secret) });
    if (r.status !== 200) throw new ChannelError(`GET /models → ${r.status}`, r.status);
    const j = JSON.parse(await new Response(r.body).text());
    const names = (j.data ?? []).map((m: { id: string }) => m.id) as string[];
    return [...new Set([...names, ...(cfg.extraModels ?? [])])];
  }

  /**
   * Server-declared context window: one oversized no-tool prompt. Providers that reject it (vLLM-style 400)
   * name the limit in the error ("maximum context length is N tokens"); an accepted prompt proves no limit
   * within reach, so the window is returned only on a named limit. The ~352k filler is a cost/coverage
   * choice: a rejected prompt bills nothing while an accepted one is priced normally (≈$0.38 at AIF), and
   * windows above ~352k (e.g. a 1M model) stay user-configured.
   */
  async probeContextWindow(cfg: ChannelConfig, secret: string | undefined, model: string): Promise<number | undefined> {
    const filler = "hi ".repeat(352_000);
    const r = await this.deps.fetcher(url(cfg, "/chat/completions"), {
      method: "POST",
      headers: this.headers(cfg, secret),
      body: JSON.stringify({ model, stream: false, max_tokens: 1, messages: [{ role: "user", content: `${filler} Reply with ok.` }] }),
    });
    const body = await new Response(r.body).text();
    if (r.status !== 400) return undefined;
    const m = /maximum context length is (\d{4,}) tokens/i.exec(body) ?? /is limited to (\d{4,}) tokens/i.exec(body);
    return m ? Number(m[1]) : undefined;
  }

  /** OpenRouter-style /models entries carry pricing.{prompt,completion} as USD-per-token strings and an optional `context_length`. */
  async priceList(cfg: ChannelConfig, secret: string | undefined): Promise<Record<string, PriceEntry> | undefined> {
    const r = await this.deps.fetcher(url(cfg, "/models"), { headers: this.headers(cfg, secret) });
    if (r.status !== 200) throw new ChannelError(`GET /models → ${r.status}`, r.status);
    const j = JSON.parse(await new Response(r.body).text());
    const out: Record<string, PriceEntry> = {};
    for (const m of (j.data ?? []) as { id?: string; pricing?: { prompt?: string; completion?: string }; context_length?: number }[]) {
      if (!m.id) continue;
      const entry = parseModelsEntry(m);
      if (entry) out[m.id] = entry;
    }
    return Object.keys(out).length ? out : undefined;
  }

  async probeCaps(cfg: ChannelConfig, secret: string | undefined, model: string): Promise<Partial<import("@stewart/models").ModelCaps>> {
    const r = await this.deps.fetcher(url(cfg, "/chat/completions"), {
      method: "POST",
      headers: this.headers(cfg, secret),
      body: JSON.stringify({
        model,
        stream: false,
        // Budget must outlast the model's thinking: AIF glm-5-3-flash used up to ~60 reasoning tokens
        // before emitting the forced tool call, so 8 made even a tool-capable model probe as "unknown".
        max_tokens: 200,
        messages: [{ role: "user", content: "Reply with ok." }],
        tools: [{ type: "function", function: { name: "noop", description: "no-op", parameters: { type: "object", properties: {} } } }],
        // Force a tool call: reasoning models otherwise spend the small budget on thinking and
        // the response carries no tool_calls, so a capable model probes as "unknown".
        tool_choice: "required",
      }),
    });
    const body = await new Response(r.body).text();
    if (r.status !== 200) {
      if (r.status >= 400 && r.status < 500 && /tool|function/i.test(body)) return { tools: "none" };
      throw new ChannelError(`probe → ${r.status}: ${body.slice(0, 200)}`, r.status);
    }
    const j = JSON.parse(body);
    const msg = j.choices?.[0]?.message;
    const tools = Array.isArray(msg?.tool_calls) ? "native" : "unknown";
    const post = async (b: Record<string, unknown>): Promise<{ status: number; json?: unknown }> => {
      const pr = await this.deps.fetcher(url(cfg, "/chat/completions"), { method: "POST", headers: this.headers(cfg, secret), body: JSON.stringify(b) });
      const text = await new Response(pr.body).text();
      return { status: pr.status, json: pr.status === 200 ? JSON.parse(text) : undefined };
    };
    if (reasoningField(cfg) === "none") {
      const reasoningSuggest = await suggestReasoningField(cfg, model, post).catch(() => undefined);
      return reasoningSuggest === undefined ? { tools } : { tools, reasoningSuggest };
    }
    const reasoningControl = await probeReasoningControl(cfg, model, post);
    return reasoningControl === undefined ? { tools } : { tools, reasoningControl };
  }

  async generateImage(cfg: ChannelConfig, secret: string | undefined, model: string, prompt: string): Promise<{ base64: string }> {
    const r = await this.deps.fetcher(url(cfg, "/images/generations"), {
      method: "POST",
      headers: this.headers(cfg, secret),
      body: JSON.stringify({ model, prompt, response_format: "b64_json" }),
    });
    const body = await new Response(r.body).text();
    if (r.status !== 200) throw new ChannelError(`POST /images/generations → ${r.status}: ${body.slice(0, 200)}`, r.status);
    const b64 = (JSON.parse(body).data?.[0]?.b64_json ?? null) as string | null;
    if (!b64) throw new ChannelError("image generation returned no data");
    return { base64: b64 };
  }

  async *chat(cfg: ChannelConfig, secret: string | undefined, req: ChatRequest): AsyncIterable<ChatEvent> {
    const dbg = this.deps.debug;
    const body = chatBody(cfg, req);
    dbg?.record({ direction: "outgoing", provider: this.type, model: req.model, payload: body });
    const deadline = firstTokenDeadline(req.signal, this.deps.firstTokenTimeoutMs ?? 120_000);
    const acc = new StreamAccumulator();
    let opened = false;
    try {
      const stream = await postForStream(
        { deps: this.deps, provider: this.type, model: req.model },
        url(cfg, "/chat/completions"),
        { headers: this.headers(cfg, secret), signal: deadline.signal, body },
        (status, text) => new ChannelError(`POST /chat/completions → ${status}: ${text.slice(0, 200)}`, status),
      );
      opened = true;
      yield* this.readStream(stream, deadline, req.model, acc);
    } catch (e) {
      const out = deadline.timedOut() ? deadline.error() : e;
      // HTTP and connection failures are already recorded by postForStream; stream failures and timeouts are recorded here.
      if (opened || out !== e) dbg?.record({ direction: "error", provider: this.type, model: req.model, payload: out instanceof Error ? out.message : String(out) });
      throw out;
    } finally {
      deadline.clear();
    }
    yield* acc.finish();
  }

  private async *readStream(stream: ReadableStream<Uint8Array>, deadline: ReturnType<typeof firstTokenDeadline>, model: string, acc: StreamAccumulator): AsyncGenerator<ChatEvent> {
    const dbg = this.deps.debug;
    for await (const data of sseData(stream, deadline.signal, this.deps.stallTimeoutMs ?? 60_000)) {
      deadline.clear();
      dbg?.record({ direction: "incoming", provider: this.type, model, payload: data });
      let j: OpenAIChunk;
      try {
        j = JSON.parse(data);
      } catch {
        continue; // fail closed on malformed chunks
      }
      for (const d of openAiDeltas(j)) yield* acc.apply(d);
    }
  }
}
