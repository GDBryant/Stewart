export const FINDING_EVIDENCE = ["verified", "unverified"] as const;
export const CHECK_STATUS = ["pass", "fail", "not run", "denied", "unavailable", "timeout"] as const;
export const JSON_BLOCK = /```json\s*\n([\s\S]*?)```/g;

/** Split a scope entry into its path and optional start-end line range. */
export function scopeOf(s: string): { path: string; range?: string } {
  const m = /^(.*):(\d+-\d+)$/.exec(s);
  return m ? { path: m[1], range: m[2] } : { path: s };
}

function objectPaths(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((e) => (typeof (e as { path?: unknown })?.path === "string" ? [(e as { path: string }).path] : []));
}

function stringPaths(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : [];
}

/** Structured path citations seeding prose resolution; malformed or absent health JSON seeds nothing. */
export function structuredCitePaths(reply: string, health: boolean): string[] {
  if (!health) return [];
  const blocks = [...reply.matchAll(JSON_BLOCK)];
  if (blocks.length !== 1) return [];
  try {
    const r = JSON.parse(blocks[0][1]) as Record<string, unknown>;
    if (!r || typeof r !== "object" || Array.isArray(r)) return [];
    return [...objectPaths(r.files), ...objectPaths(r.findings), ...stringPaths(r.notChecked)];
  } catch {
    return [];
  }
}

export const HEALTH_REPORT_FORMAT = `{"files":[{"path":"src/a.ts","loc":0,"score":0,"band":"Green|Yellow|Red"}],"findings":[{"path":"src/a.ts","line":0,"smell":"...","severity":"high|med|low","refactor":"...","evidence":"verified|unverified","verification":"required when unverified"}],"notChecked":["src/b.ts"],"checks":[{"name":"...","command":"...","status":"${CHECK_STATUS.join("|")}","detail":"..."}]}`;

export function healthReportInstruction(scope?: string[]): string {
  if (!scope?.length)
    return `Project-checks report required. Detect and run all configured project quality gates once (typecheck, lint/structural gates, test/coverage preferring coverage, and any secondary-language test/coverage suite); never skip a command on an assumed constraint without running it. End the reply with exactly one \`\`\`json block matching ${HEALTH_REPORT_FORMAT}. files, findings and notChecked must be empty arrays; report only checks. Each check status is the observed tool outcome: pass, fail, not run, denied, unavailable or timeout; never infer an unavailable executable from a policy denial.`;
  return `Health report required. Declared scope (cover every entry exactly): ${scope.join(", ")}. End the reply with exactly one \`\`\`json block matching ${HEALTH_REPORT_FORMAT}. Paths are project-root-relative; omit files[].range entirely for a whole-file scope; a scope path:start-end needs files[].range "start-end". Mark each finding verified only when behavior was directly checked; use unverified for hypotheses or unavailable evidence and name the missing check in verification. Use denied, unavailable or timeout for checks instead of claiming a cause not observed.`;
}

export function healthRepairInstruction(errors: string, hints?: string): string {
  const text = `The previous health report failed validation: ${errors}. Rewrite the previous reply into the required health-report format, preserving the findings and check results already gathered. Do not use tools, re-read code, rerun checks, or change conclusions. Return only the corrected final answer ending with exactly one \`\`\`json block matching ${HEALTH_REPORT_FORMAT}.`;
  return hints ? `${text}\n${hints}` : text;
}

export function citeRepairInstruction(errors: string, hints?: string): string {
  const text = `The previous reply failed the citation check: ${errors}. Rewrite the previous reply with every file citation as one existing project-root-relative path per token (no short forms, no "a.ts/b.ts"; join alternatives with "or"). For a file that does not exist: remove it, or if it is a suggested new file write it as "proposed: <path>". Do not use tools or change conclusions. Return only the corrected final answer.`;
  return hints ? `${text}\n${hints}` : text;
}
