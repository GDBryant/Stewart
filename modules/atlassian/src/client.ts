// AtlassianClient over kernel Fetcher: Basic auth header, AbortSignal, byte cap, retry policy (429/5xx), 401 callback.
import { errorMessage, systemClock, type Clock, type Fetcher } from "@stewart/kernel";
import { AtlassianError, parseSiteRef } from "./types.js";

export interface ClientOpts {
  fetch: Fetcher;
  siteRef: string;
  auth: () => string | undefined;
  clock?: Clock;
  onUnauthorized?: () => void;
  /** Per-product base URLs; default `https://${siteRef}` for both. Reserved for scoped tokens (D20). */
  baseUrl?: { jira: string; confluence: string };
  /** Max response bytes to read before truncating (default 512 KiB). */
  maxBytes?: number;
}

export const DEFAULT_MAX_BYTES = 524_288;

/** Browser URL on the site: `baseUrl` (with or without `https://`) + `path` joined verbatim (no slash added or normalized). Internal; not re-exported from api.ts. */
export function siteUrl(baseUrl: string, path: string): string {
  return `https://${baseUrl.replace("https://", "")}${path}`;
}

interface JsonOpts { signal?: AbortSignal; idempotent?: boolean }

/** Stream the response body up to `maxBytes`; throw on overshoot. */
async function readBody(res: { body: ReadableStream<Uint8Array> | null }, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array | undefined> {
  if (!res.body) return undefined;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new AtlassianError("Upstream", "response exceeded byte cap");
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  return concat(chunks, total);
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

function firstErrorMessages(j: Record<string, unknown>): string {
  const errs = j["errorMessages"];
  return Array.isArray(errs) && typeof errs[0] === "string" ? errs[0]! : "";
}

function firstErrorsDetail(j: Record<string, unknown>): string {
  const errors = j["errors"];
  if (!errors || typeof errors !== "object") return "";
  const c = (errors as Record<string, unknown>)["comment"];
  if (typeof c === "string") return c;
  const first = (errors as unknown[])[0];
  const title = first && typeof first === "object" ? (first as Record<string, unknown>)["title"] : undefined;
  return typeof title === "string" ? title : "";
}

function firstMessage(j: Record<string, unknown>): string {
  return typeof j["message"] === "string" ? j["message"] : "";
}

function firstSpringDetail(j: Record<string, unknown>): string {
  // Spring-style 404 envelope (ASD-8 live capture on altron: the v3 per-project createmeta route
  // is gone, so Jira answers `{"title":"Not Found","detail":"No endpoint GET ..."}`).
  return (typeof j["detail"] === "string" ? j["detail"] : "") || (typeof j["title"] === "string" ? j["title"] : "");
}

/** First non-empty of the envelope variants (Jira's errorMessages/errors/message first, Spring detail last). */
export function serverDetail(status: number, text: string): string {
  if (status === 401) return "";
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return "";
  }
  return firstErrorMessages(j) || firstErrorsDetail(j) || firstMessage(j) || firstSpringDetail(j);
}

export class AtlassianClient {
  readonly baseUrl: string;
  private readonly authFn: () => string | undefined;
  private readonly maxBytes: number;

  constructor(private readonly opts: ClientOpts) {
    this.baseUrl = opts.baseUrl?.jira ?? `https://${parseSiteRef(opts.siteRef)}`;
    this.authFn = opts.auth;
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  async getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request<T>(path, "GET", undefined, { signal, idempotent: true });
  }

  async postJson<T>(path: string, body: unknown, o: { signal?: AbortSignal; idempotent?: boolean } = {}): Promise<T> {
    return this.request<T>(path, "POST", body, o);
  }

  /** PUT with a JSON body (Confluence v2 page update); never idempotent by default (D12: writes are not retried). */
  async putJson<T>(path: string, body: unknown, o: { signal?: AbortSignal; idempotent?: boolean } = {}): Promise<T> {
    return this.request<T>(path, "PUT", body, o);
  }

  private async request<T>(
    path: string, method: string, body: unknown, o: JsonOpts,
  ): Promise<T> {
    const auth = this.authFn();
    if (auth === undefined) throw new AtlassianError("NotAuthed", "not authenticated");
    let attempt = 0;
    for (;;) {
      const res = await this.once({ path, method, body, auth, o });
      if (await this.retryable(res, o.idempotent === true, attempt, o.signal)) {
        attempt++;
        continue;
      }
      if (res instanceof AtlassianError) throw res;
      const { status, headers, text } = res;
      if (status >= 200 && status < 300) return this.parse<T>(text);
      this.throwFor(status, headers, text);
    }
  }

  /** 429 (retry-after <= 10 s) or first-attempt 5xx on a read/idempotent call: sleep and retry once. */
  private async retryable(
    res: { status: number; headers: Record<string, string> } | AtlassianError,
    idempotent: boolean, attempt: number, signal?: AbortSignal,
  ): Promise<boolean> {
    if (res instanceof AtlassianError || attempt > 0) return false;
    if (res.status === 429) {
      const ra = parseRetryAfter(res.headers["retry-after"]) ?? 5;
      if (ra <= 10) { await this.sleep(ra * 1000, signal); return true; }
      return false;
    }
    const retry5xx = res.status >= 500 && res.status <= 599 && idempotent;
    if (retry5xx) await this.sleep(500, signal);
    return retry5xx;
  }

  private throwFor(status: number, headers: Record<string, string>, text: string): never {
    if (status === 401) {
      this.opts.onUnauthorized?.();
      throw new AtlassianError("NotAuthed", "Atlassian token rejected or expired (401)", { status: 401 });
    }
    if (status === 403) throw new AtlassianError("NoAccess", "No permission for this Atlassian resource (403)", { status: 403, detail: serverDetail(status, text) });
    if (status === 404) throw new AtlassianError("NotFound", "Resource not found or no permission (404)", { status: 404, detail: serverDetail(status, text) });
    if (status === 409) throw new AtlassianError("Upstream", "page was modified (409); do not retry", { status: 409 });
    if (status === 429) {
      const ra = parseRetryAfter(headers["retry-after"]) ?? 5;
      throw new AtlassianError("RateLimited", `Rate limited; retry after ${ra}s`, { status: 429, retryAfterSec: ra });
    }
    const msg = status >= 500 && status <= 599 ? `Atlassian upstream error (${status})` : `Atlassian HTTP ${status}`;
    const e = new AtlassianError("Upstream", msg, { status });
    const detail = serverDetail(status, text);
    if (detail) e.message = `${e.message} — ${detail}`;
    throw e;
  }

  /** One HTTP attempt; maps network failures to `Network` (aborts rethrow as-is). */
  private async once(
    a: { path: string; method: string; body: unknown; auth: string; o: JsonOpts },
  ): Promise<{ status: number; headers: Record<string, string>; text: string } | AtlassianError> {
    const { path, method, body, auth } = a;
    const signal = a.o.signal;
    let res;
    try {
      const withJsonBody = method === "POST" || method === "PUT";
      res = await this.opts.fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: auth, Accept: "application/json", ...(withJsonBody ? { "Content-Type": "application/json" } : {}) },
        ...(withJsonBody ? { body: body === undefined ? undefined : JSON.stringify(body) } : {}),
        signal,
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new AtlassianError("Network", errorMessage(e));
    }
    const text = new TextDecoder().decode(await readBody(res, this.maxBytes, signal));
    return { status: res.status, headers: res.headers, text };
  }

  private parse<T>(text: string): T {
    if (text === "") return undefined as T;
    return JSON.parse(text) as T;
  }

  private async sleep(ms: number, signal?: AbortSignal): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const t = this.opts.clock?.setTimeout ?? systemClock.setTimeout;
      const onAbort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
      let h: { cancel(): void };
      const cleanup = () => {
        h?.cancel();
        signal?.removeEventListener("abort", onAbort);
      };
      h = t(() => { cleanup(); resolve(); }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

function parseRetryAfter(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}
