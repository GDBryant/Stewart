type Atom = { re: string; next: number };

const SPECIAL = /[.+^$()|\\{}]/g;
const escapeLit = (c: string): string => c.replace(SPECIAL, "\\$&");

function globStar(glob: string, i: number): Atom {
  if (glob[i + 1] === "*") {
    if (glob[i + 2] === "/") return { re: "(?:[^/]+/)*", next: i + 3 };
    return { re: ".*", next: i + 2 };
  }
  return { re: "[^/]*", next: i + 1 };
}

/** `[abc]` / `[!abc]` / `[^abc]` / `[a-z]`; a class never matches `/`. */
function globClass(glob: string, i: number): Atom {
  const start = glob[i + 1] === "!" || glob[i + 1] === "^" ? i + 2 : i + 1;
  const j = glob.indexOf("]", start + 1); // `]` right after `[` / `[!` is a literal member
  if (j === -1) throw new Error("invalid glob: unterminated [");
  const negated = start !== i + 1;
  const members = glob.slice(start, j).replace(/[\\^[\]]/g, "\\$&");
  return { re: negated ? `(?!/)[^/${members}]` : `(?!/)[${members}]`, next: j + 1 };
}

/** `{a,b}`: each alternative is translated like any glob (no nesting). */
function globBrace(glob: string, i: number): Atom {
  const j = glob.indexOf("}", i + 1);
  if (j === -1) throw new Error("invalid glob: unterminated {");
  const alts = glob.slice(i + 1, j).split(",").map(translate);
  return { re: `(?:${alts.join("|")})`, next: j + 1 };
}

const GLOB_ATOMS: Record<string, (glob: string, i: number) => Atom> = {
  "*": globStar,
  "?": (_glob, i) => ({ re: "[^/]", next: i + 1 }),
  "[": globClass,
  "{": globBrace,
};

function translate(glob: string): string {
  let re = "";
  let i = 0;
  while (i < glob.length) {
    const h = GLOB_ATOMS[glob[i]];
    const r = h ? h(glob, i) : { re: escapeLit(glob[i]), next: i + 1 };
    re += r.re;
    i = r.next;
  }
  return re;
}

/**
 * Glob → anchored RegExp: `**` crosses directories (`**\/` also matches zero), `*`/`?` stay in a segment,
 * `[..]`/`[!..]` classes (never `/`), `{a,b}` alternation. Throws on an unterminated `[` or `{`.
 */
export function globToRegex(glob: string): RegExp {
  return new RegExp(`^${translate(glob)}$`);
}

/** The error message for a glob that does not compile, else undefined. */
export function globError(glob: string): string | undefined {
  try {
    globToRegex(glob);
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * Path match for permission checks: separators and a leading `./` are normalised, and a malformed
 * pattern matches nothing (fails closed).
 */
export function matchGlob(pattern: string, path: string): boolean {
  const p = path.replace(/\\/g, "/").replace(/^\.?\//, "");
  try {
    return globToRegex(pattern.replace(/\\/g, "/")).test(p);
  } catch {
    return false;
  }
}
