// Integrations handlers: Atlassian connect-from-Settings (M2). Status/disconnect are
// pure in-memory snapshots; connect verifies via /myself then persists; readEnv is the
// explicit "Import from .env" click (trusted workspaces only, token never leaves core).
import { errorMessage } from "@stewart/kernel";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { AtlassianSiteConfig } from "@stewart/atlassian";
import type { CoreCtx, ProjectCtx } from "./types.js";

export const ENV_SITE = "ATLASSIAN_API_BASE_URL";
export const ENV_EMAIL = "ATLASSIAN_API_EMAIL";
export const ENV_TOKEN = "ATLASSIAN_API_KEY";

export interface EnvValues {
  site?: string;
  email?: string;
  token?: string;
}

export interface EnvImport {
  found: boolean;
  site?: string;
  email?: string;
  hasToken: boolean;
  missing?: string[];
  error?: string;
}

/** Tolerant .env line parse: optional `export `, optional matching quotes, comments/blanks skipped. */
function unquote(value: string): string {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1);
  }
  return value;
}

export function parseEnvLine(line: string): [string, string] | undefined {
  const t = line.trim();
  if (!t || t.startsWith("#")) return undefined;
  const stripped = t.startsWith("export ") ? t.slice(7).trim() : t;
  const eq = stripped.indexOf("=");
  if (eq <= 0) return undefined;
  const key = stripped.slice(0, eq).trim();
  const value = unquote(stripped.slice(eq + 1).trim());
  return key ? [key, value] : undefined;
}

/** Read the workspace `.env` once per explicit click; never writes, never caches. */
export async function readAtlassianEnv(ctx: Pick<ProjectCtx, "trusted" | "host">): Promise<EnvImport> {
  if (!ctx.trusted) return { found: false, hasToken: false, error: "Import needs a trusted workspace" };
  let text: string;
  try {
    text = (await ctx.host.files.read(".env")).content;
  } catch {
    return { found: false, hasToken: false };
  }
  return envImportFrom(text);
}

/** Pure part of the .env import, split out for tests + the token re-read. */
export function envImportFrom(text: string): EnvImport {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const kv = parseEnvLine(line);
    if (kv) values.set(kv[0], kv[1]);
  }
  if (!values.size) return { found: false, hasToken: false };
  const site = values.get(ENV_SITE);
  const email = values.get(ENV_EMAIL);
  const token = values.get(ENV_TOKEN);
  const missing = [ENV_SITE, ENV_EMAIL, ENV_TOKEN].filter((k) => !values.has(k));
  return {
    found: true,
    ...(site !== undefined ? { site } : {}),
    ...(email !== undefined ? { email } : {}),
    hasToken: token !== undefined,
    ...(missing.length ? { missing } : {}),
  };
}

/** Raw ENV_TOKEN value from .env text (core-internal; never part of the EnvImport sent to the webview, D15). */
function envTokenFrom(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const kv = parseEnvLine(line);
    if (kv?.[0] === ENV_TOKEN) return kv[1];
  }
  return undefined;
}

/** Token for a connect request: explicit param, or re-read from .env with `tokenFrom: "env"` (D15). */
export async function resolveToken(core: CoreCtx, ctx: Pick<ProjectCtx, "trusted" | "host">, params: { token?: string; tokenFrom?: "env" }): Promise<string> {
  if (params.token !== undefined && params.tokenFrom !== undefined) throw new Error("pass either token or tokenFrom, not both");
  if (params.token !== undefined) {
    const t = params.token.trim();
    if (!t) throw new Error("token must not be empty");
    return t;
  }
  if (params.tokenFrom !== "env") throw new Error("pass either token or tokenFrom: \"env\"");
  if (!ctx.trusted) throw new Error("Import needs a trusted workspace");
  let text: string;
  try {
    text = (await ctx.host.files.read(".env")).content; // single read: the check and the token come from the same text
  } catch {
    throw new Error(`no ${ENV_TOKEN} in .env`);
  }
  const token = envTokenFrom(text);
  if (!token?.trim()) throw new Error(`no ${ENV_TOKEN} in .env`);
  return token;
}

/** Persist the sites list into the user settings.yaml, preserving every other key (SelfWriteGuard-recorded). */
export async function saveAtlassianSites(core: CoreCtx, projectId: string, sites: AtlassianSiteConfig[]): Promise<void> {
  const file = "settings.yaml";
  const user = await core.deps.userConfig.read();
  const doc = parseYaml(user[file] ?? "") as Record<string, unknown> | null;
  const base = doc && typeof doc === "object" ? { ...(doc as Record<string, unknown>) } : { version: 1 };
  const next = withAtlassianSites(base, sites);
  const yaml = stringifyYaml(next);
  core.userGuard.recordWrite(file, yaml);
  await core.deps.userConfig.write(file, yaml);
  await core.reload(projectId);
}

/** Pure settings.yaml surgery: replace only integrations.atlassian.sites; drop empties. */
export function withAtlassianSites(doc: Record<string, unknown>, sites: AtlassianSiteConfig[]): Record<string, unknown> {
  const out = { ...doc };
  const integrations = { ...((out.integrations as Record<string, unknown> | undefined) ?? {}) };
  const atlassian = { ...((integrations.atlassian as Record<string, unknown> | undefined) ?? {}) };
  if (sites.length > 0) atlassian.sites = sites;
  else delete atlassian.sites;
  if (Object.keys(atlassian).length > 0) integrations.atlassian = atlassian;
  else delete integrations.atlassian;
  if (Object.keys(integrations).length > 0) out.integrations = integrations;
  else delete out.integrations;
  return out;
}

export async function handleAtlassianStatus(core: CoreCtx, params: unknown): Promise<unknown> {
  const p = params as { projectId: string };
  core.ctx(p.projectId);
  return { sites: core.atlassian.status() };
}

export async function handleAtlassianConnect(core: CoreCtx, params: unknown): Promise<unknown> {
  const p = params as { projectId: string; site: string; email: string; token?: string; tokenFrom?: "env" };
  const ctx = core.ctx(p.projectId);
  const token = await resolveToken(core, ctx, p);
  const site = await core.atlassian.connect({ site: p.site, email: p.email, token }, ctx.host.secrets);
  return { ok: true, site, sites: core.atlassian.status() };
}

export async function handleAtlassianDisconnect(core: CoreCtx, params: unknown): Promise<unknown> {
  const p = params as { projectId: string; siteRef: string };
  const ctx = core.ctx(p.projectId);
  await core.atlassian.disconnect(p.siteRef, ctx.host.secrets);
  return { ok: true, sites: core.atlassian.status() };
}

export async function handleAtlassianReadEnv(core: CoreCtx, params: unknown): Promise<unknown> {
  const p = params as { projectId: string };
  core.ctx(p.projectId);
  try {
    return await readAtlassianEnv(core.ctx(p.projectId));
  } catch (e) {
    return { found: false, hasToken: false, error: errorMessage(e) };
  }
}
