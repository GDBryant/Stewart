// Domain types, site/URL validation and typed errors for @stewart/atlassian.
import { errorMessage } from "@stewart/kernel";

export type AtlassianErrorCode =
  | "InvalidSite" | "NotAuthed" | "NoAccess" | "NotFound" | "RateLimited" | "Upstream" | "Network";

export class AtlassianError extends Error {
  constructor(
    readonly code: AtlassianErrorCode,
    message: string,
    readonly opts?: { status?: number; retryAfterSec?: number; /** First server errorMessages entry, for detail in mapped errors. */ detail?: string },
  ) { super(message); }
}

export interface AtlassianSiteConfig {
  /** Normalized host, e.g. "acme.atlassian.net". */
  site: string;
  email: string;
}

export interface AtlassianSiteStatus {
  ref: string;
  email: string;
  displayName?: string;
  state: "connected" | "not_authenticated";
  lastChecked?: number;
}

export interface JiraComment { id: string; author: string; created: string; body: string }
/** `name` is the action label (e.g. "Deployment Ready"); `toStatus` is the resulting status (`to.name`) — they differ on real workflows (M0). */
export interface JiraTransition { id: string; name: string; toStatus: string }
export interface JiraIssue {
  key: string; summary: string; description: string;
  status: string; statusCategory: string; type: string;
  assignee?: string; reporter?: string; parentKey?: string;
  labels: string[]; url: string;
  comments: JiraComment[]; transitions: JiraTransition[];
}
export interface JiraSearchRow { key: string; summary: string; status: string; assignee?: string; url: string }
/** `url` is constructed: the v2 children response carries no links — use `https://<site>/wiki/pages/viewpage.action?pageId=<id>` (M0). */
export interface ConfluenceChild { id: string; title: string; url: string }
/** `body` is `null` when the API does not return `body.storage` (e.g. `view` permission missing) — do not guess. */
export interface ConfluencePage {
  id: string; title: string; spaceKey?: string; url: string;
  body: string | null;
  version?: number; modified?: string;
  children?: ConfluenceChild[];
}
export interface ConfluenceSearchRow { id: string; title: string; spaceKey?: string; url: string }
/** `next`: opaque continuation token — Jira `nextPageToken` or Confluence v2 `cursor`/`start` offset (M0-verified shapes). */
export interface Page<T> { results: T[]; next?: string }

/** `[A-Z][A-Z0-9_]{0,15}-\d+`, matched case-insensitively then uppercased before any request (M0: keys are case-insensitive server-side). */
export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{0,15}-\d+$/i;

/** Single-label `<site>.atlassian.net`: Atlassian Cloud sites never have a deeper subdomain. */
const SITE_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/;

export function isJiraKey(key: string): boolean {
  return JIRA_KEY_RE.test(key);
}

/** Uppercased Jira key or an `InvalidSite`-style refusal (used before any network call). */
export function normalizeJiraKey(key: string): string {
  const k = key.trim().toUpperCase();
  if (!JIRA_KEY_RE.test(k)) throw new AtlassianError("InvalidSite", `invalid Jira issue key '${key}' (expected e.g. PROJ-123)`);
  return k;
}

/** Accepts "https://acme.atlassian.net", "https://acme.atlassian.net/", or "acme.atlassian.net".
 *  Rejects http:, non-.atlassian.net, ports, userinfo, paths/queries, or invalid hostnames. */
export function parseSiteRef(input: string): string {
  const raw = input.trim();
  const host = raw.includes("://") ? hostFromUrl(raw) : raw;
  const lower = host.toLowerCase();
  if (!SITE_HOST_RE.test(lower)) throw new AtlassianError("InvalidSite", "site must be an https://<name>.atlassian.net host");
  return lower;
}

function hostFromUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AtlassianError("InvalidSite", "site must be an https://<name>.atlassian.net host");
  }
  const bad = u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.port !== ""
    || (u.pathname !== "/" && u.pathname !== "") || u.search !== "" || u.hash !== "";
  if (bad) throw new AtlassianError("InvalidSite", "site must be an https://<name>.atlassian.net host");
  return u.hostname;
}

/** Extracts { siteRef, pageId } from https://<site>.atlassian.net/wiki/spaces/<SPACE>/pages/<id>(/...)
 *  or /wiki/pages/viewpage.action?pageId=<id>. Throws InvalidSite if host is not a valid atlassian.net host.
 *  Tiny links (/wiki/x/<code>) and space home URLs carry no page id: throw InvalidSite "use the full page URL or the page id". */
export function parseConfluenceUrl(raw: string): { siteRef: string; pageId: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new AtlassianError("InvalidSite", "use the full page URL or the page id");
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash) {
    throw new AtlassianError("InvalidSite", "site must be an https://<name>.atlassian.net host");
  }
  const siteRef = parseSiteRef(u.hostname);
  const pageId = confluencePageId(u);
  if (!pageId || !/^\d+$/.test(pageId)) throw new AtlassianError("InvalidSite", "use the full page URL or the page id");
  return { siteRef, pageId };
}

function confluencePageId(u: URL): string | undefined {
  const m = /^\/wiki\/spaces\/[^/]+\/pages\/(\d+)(?:\/.*)?$/.exec(u.pathname);
  if (m?.[1]) return m[1];
  if (u.pathname === "/wiki/pages/viewpage.action") return u.searchParams.get("pageId") ?? undefined;
  return undefined;
}

/** Message of an unknown thrown value, prefixed for tool output. */
export function atlassianErrorMessage(e: unknown): string {
  return errorMessage(e);
}
