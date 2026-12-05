import { citeRepairInstruction, failureText, healthRepairInstruction, type CheckResult, type Evidence } from "@stewart/tasks";

function citationTrigger(e: Evidence): boolean {
  return e.code === "citation_missing" || e.code === "citation_remounted" || (e.code === "health_invalid" && e.cite !== undefined);
}

function citeLines(res: CheckResult): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of res.evidence) {
    const c = e.cite;
    const line = c?.resolved ? `${c.token} → ${c.resolved}` : c?.candidates?.length ? `${c.token} is ambiguous: ${c.candidates.join(" | ")}` : "";
    if (line && !seen.has(line) && out.length < 10) {
      seen.add(line);
      out.push(line);
    }
  }
  return out;
}

/** Hint lines for the next prompt, or undefined when no citation path issue occurred. */
export function citeHint(res: CheckResult, base: string): string | undefined {
  if (!res.evidence.some(citationTrigger)) return undefined;
  const lines = citeLines(res);
  if (base !== ".") lines.unshift(`project-root=${base} — cite files as paths relative to this root`);
  return lines.length ? lines.join("\n") : undefined;
}

function healthRepairable(e: Evidence, health: boolean): boolean {
  if (!health || e.code !== "health_invalid") return false;
  if (e.cite?.resolved) return true;
  return !e.detail.includes("missing file") && !e.detail.includes("scope not covered");
}

function repairable(e: Evidence, health: boolean): boolean {
  return e.code === "citation_missing" || healthRepairable(e, health);
}

/** What a 1-turn tool-less repair should say, or null when the failure is not repairable. */
export function repairPlan(res: CheckResult, health: boolean, hint: string | undefined, fallbackError: string): { reason: string; instruction: string } | null {
  const failed = res.evidence.filter((e) => !e.ok);
  if (!failed.length || !failed.every((e) => repairable(e, health))) return null;
  const errors = failureText(res) || fallbackError;
  return health
    ? { reason: "health report format", instruction: healthRepairInstruction(errors, hint) }
    : { reason: "citations", instruction: citeRepairInstruction(errors, hint) };
}
