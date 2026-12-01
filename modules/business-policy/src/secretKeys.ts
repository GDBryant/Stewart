import type { AssignmentContext } from "./secretTypes.js";

const ENDINGS = [
  "password",
  "passwd",
  "passphrase",
  "secret",
  "token",
  "apikey",
  "accesskey",
  "accesstoken",
  "refreshtoken",
  "authtoken",
  "sessiontoken",
  "privatekey",
  "clientsecret",
  "secretkey",
];

const NON_SECRET_PREFIX = new Set(["next", "prev", "previous", "page", "cursor", "continuation", "max", "min", "num", "count", "total", "input", "output", "cache", "line", "csrf", "xsrf"]);
const PLACEHOLDER = /^(?:<.*>|\$\{.*\}|\$[A-Za-z_]+|\{\{.*\}\}|%.*%|\*+|\.+|changeme|change_me|your[-_ ].*|example|password|passwd|secret|token|redacted|null|nil|undefined|none|true|false|string|number|boolean|any|unknown|required)$/i;
const TYPE_WORD = /^(?:string|number|boolean|any|unknown|required)[)\],;]*$/i;
const CONTEXT = /\b(?:database|db|service|account|user|admin)\s+(?:password|passphrase|secret|token|api key)\s*:/i;

function splitKey(raw: string): string[] {
  const clean = raw.replace(/^export\s+/i, "").replace(/^["']|["']$/g, "");
  const spaced = clean.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^A-Za-z0-9]+/g, " ");
  return spaced.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Exact credential names and recognized prefixed variants; plurals and derived words do not count. */
export function credentialKey(raw: string): boolean {
  const parts = splitKey(raw);
  const joined = parts.join("");
  if (parts.length > 1 && parts[parts.length - 1] === "pwd") return true;
  if (parts.length > 1 && parts[parts.length - 1] === "token" && parts.slice(0, -1).some((p) => NON_SECRET_PREFIX.has(p))) return false;
  return parts.length > 0 && ENDINGS.some((end) => joined === end || (parts.length > 1 && joined.endsWith(end)));
}

function stripOuterNoise(value: string): string {
  return value.trim().replace(/^[({[]+/, "").replace(/[)}\],;.]+$/, "").trim();
}

function placeholder(value: string): boolean {
  const v = stripOuterNoise(value);
  return v === "" || PLACEHOLDER.test(v) || /^x{3,}$/i.test(v) || TYPE_WORD.test(v);
}

function memberAccess(v: string): boolean {
  return /^[A-Za-z_$][\w$]*(?:\?\.\s*[A-Za-z_$][\w$]*|\.\s*[A-Za-z_$][\w$]*|\[[^\]\n]*\])+$/.test(v);
}

function prefixedReference(v: string): boolean {
  return /^(?:await\b|process\.env|os\.environ|os\.getenv|env\.|config\.|this\.|req\.|args\.)/i.test(v);
}

function expression(value: string): boolean {
  const v = stripOuterNoise(value);
  if (!v) return true;
  if (v.startsWith("`") || v.includes("${")) return true;
  if (prefixedReference(v) || memberAccess(v)) return true;
  if (/\(/.test(v)) return true;
  return /^(?:new|await|typeof|delete|void)\b/.test(v);
}

function credentialShape(v: string): boolean {
  return /\d/.test(v) || /[_+/.=-]/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v));
}

function freeTextSecret(value: string, quoted: boolean, sep: string, line: string): boolean {
  const v = stripOuterNoise(value);
  if (quoted) return true;
  if (CONTEXT.test(line)) return true;
  if (sep === "=") return true;
  if (/^[A-Za-z]+$/.test(v)) return false;
  return !/\s/.test(v) && credentialShape(v);
}

/** A literal credential value, with references, type annotations, expressions and placeholders excluded. */
export function secretValue(value: string, quoted: boolean, ctx: AssignmentContext): boolean {
  const v = stripOuterNoise(value);
  if (placeholder(v) || expression(v)) return false;
  if (ctx.format === "source") return quoted;
  if (ctx.format === "json") return quoted || /^-?\d+(?:\.\d+)?$/.test(v);
  if (ctx.format !== "unknown") return true;
  return freeTextSecret(v, quoted, ctx.sep, ctx.line);
}
