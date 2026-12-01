import type { Json, ToolSpec } from "@stewart/kernel";
import { MAX_FILE_BYTES, MAX_SEARCH_RESULTS, type ProjectPaths } from "./projectPaths.js";
import { arg, optBool, optInt, schema, str, int, bool, ProjectTool } from "./toolBase.js";
import { contentLines, isBinary, projectFileText, projectLabel, UninspectableError } from "./textScan.js";
import type { ToolExecCtx } from "./types.js";

function queryRegex(query: string, useRegex: boolean): RegExp | null {
  if (!useRegex) return null;
  try {
    return new RegExp(query);
  } catch (e) {
    throw new Error(`invalid regex: ${e instanceof Error ? e.message : e}`);
  }
}

interface Matcher {
  query: string;
  regex: RegExp | null;
}

interface SearchOpts extends Matcher {
  dir: string;
  max: number;
  ctx?: ToolExecCtx;
}

function lineHits(line: string, m: Matcher): boolean {
  return m.regex ? m.regex.test(line) : line.includes(m.query);
}

/** Appends matching `label:line: text` rows to `results` up to `max`; returns how many matches did not fit. */
function scanContent(o: SearchOpts & { label: string; content: string }, results: string[]): number {
  let overflow = 0;
  contentLines(o.content).forEach((line, i) => {
    if (!lineHits(line, o)) return;
    if (results.length < o.max) results.push(`${o.label}:${i + 1}: ${line}`);
    else overflow++;
  });
  return overflow;
}

/**
 * One file. A raw pre-check skips files with no candidate line; otherwise the whole file is projected
 * before hits are selected, and hits are selected on the projected text (no match oracle on redacted lines).
 */
async function searchFile(paths: ProjectPaths, rel: string, o: SearchOpts, results: string[]): Promise<number> {
  const st = await paths.stat(rel);
  if (st.size > MAX_FILE_BYTES) return 0;
  const { content: raw } = await paths.read(rel);
  if (isBinary(raw) || !contentLines(raw).some((l) => lineHits(l, o))) return 0;
  const content = projectFileText(raw, rel, o.ctx);
  return scanContent({ ...o, label: projectLabel(rel, o.ctx), content }, results);
}

async function searchTree(paths: ProjectPaths, o: SearchOpts): Promise<{ results: string[]; overflow: number }> {
  const results: string[] = [];
  let overflow = 0;
  const listed = await paths.list(o.dir).catch(() => [] as string[]);
  const files = listed.length === 0 && o.dir !== "." ? [o.dir] : listed;
  for (const rel of files) {
    if (results.length >= o.max) {
      overflow++;
      continue;
    }
    try {
      overflow += await searchFile(paths, rel, o, results);
    } catch (e) {
      if (e instanceof UninspectableError) throw e;
    }
  }
  return { results, overflow };
}

export class Search extends ProjectTool {
  spec: ToolSpec = {
    name: "Search",
    description: "Search file contents in the project",
    parameters: schema({ query: str, regex: bool, path: str, max_results: int }, ["query"]),
  };
  requiresApproval = false;

  async execute(args: Json, _preview: unknown, _signal: AbortSignal, ctx?: ToolExecCtx): Promise<string> {
    const query = arg(args, "query");
    const regex = queryRegex(query, optBool(args, "regex"));
    const dir = args["path"] !== undefined ? await this.paths.resolveRead(arg(args, "path")) : ".";
    if (!(await this.paths.exists(dir))) throw new Error(`file not found: ${dir}`);
    const max = Math.min(Math.max(optInt(args, "max_results") ?? MAX_SEARCH_RESULTS, 1), MAX_SEARCH_RESULTS);
    const { results, overflow } = await searchTree(this.paths, { dir, query, regex, max, ctx });
    if (overflow > 0) results.push(`[${overflow} more]`);
    return results.length === 0 ? "no matches" : results.join("\n");
  }
}
