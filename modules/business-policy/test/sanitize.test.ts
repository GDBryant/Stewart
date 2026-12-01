import { describe, expect, it } from "vitest";
import { inspectCall, sanitizeText } from "../src/api.js";

const redacted = (text: string, format: Parameters<typeof sanitizeText>[1] = "unknown") => {
  const out = sanitizeText(text, format);
  if (out.status !== "redacted") throw new Error(`expected redacted, got ${out.status}`);
  return out;
};

const clean = (text: string, format: Parameters<typeof sanitizeText>[1] = "unknown") => {
  const out = sanitizeText(text, format);
  if (out.status !== "clean") throw new Error(`expected clean, got ${out.status}`);
  return out.text;
};

describe("sanitizeText detector accuracy", () => {
  it.each([
    "passed: ran.passed",
    "tokens: out.inTokens",
    "passwords: o?.passwords",
    "secret = await",
    "token: string)",
    "tokens: `numCtx`",
    "secrets = await",
    "Secrets: `STEWART_SECRET_<REF>`",
  ])("leaves the confirmed benign example untouched: %s", (text) => {
    expect(clean(text, "source")).toBe(text);
  });

  it.each([
    ["password: wintergarden", "yaml"],
    ["password=abc", "env"],
    ['password="my synthetic credential"', "env"],
  ] as const)("redacts a formerly missed credential %s", (text, format) => {
    const out = redacted(text, format);
    expect(out.text).not.toContain("wintergarden");
    expect(out.text).not.toContain("abc");
    expect(out.text).not.toContain("my synthetic credential");
    expect(out.kinds).toContain("secret assignment");
  });

  it("redacts exact credential variants but not plurals, counters or boolean results", () => {
    expect(sanitizeText("DB_PASSWORD=wintergarden", "env").status).toBe("redacted");
    expect(sanitizeText('{"clientSecret":"wintergarden"}', "json").status).toBe("redacted");
    expect(sanitizeText('{"api_key":"x"}', "json").status).toBe("redacted");
    expect(sanitizeText('{"access_token":"x"}', "json").status).toBe("redacted");
    expect(sanitizeText("passwords: o?.passwords", "source").status).toBe("clean");
    expect(sanitizeText("tokens: out.inTokens", "source").status).toBe("clean");
    expect(sanitizeText("passed: ran.passed", "source").status).toBe("clean");
  });

  it("accepts short, quoted, escaped and whitespace-containing config literals", () => {
    for (const text of ["password=abc", 'password="my synthetic credential"', String.raw`password="escaped \"secret\" value"`]) {
      const out = redacted(text, "env");
      expect(out.text).toBe("# [Stewart: secret redacted]");
    }
  });

  it("keeps free-text ambiguity rules", () => {
    expect(sanitizeText("password: hunter2").status).toBe("redacted");
    expect(sanitizeText("password: wintergarden").status).toBe("clean");
    expect(sanitizeText("database password: wintergarden").status).toBe("redacted");
    expect(sanitizeText('password: "wintergarden"').status).toBe("redacted");
  });
});

describe("sanitizeText rendering", () => {
  it("replaces whole intersecting lines once and preserves adjacent clean lines and LF/CRLF", () => {
    const text = "before\r\npassword=abc\r\nmiddle\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nafter\n";
    const out = redacted(text, "env");
    expect(out.text).toBe(
      "before\r\n# [Stewart: secret redacted]\r\nmiddle\n# [Stewart: secret redacted]\n# [Stewart: secret redacted]\n# [Stewart: secret redacted]\nafter\n",
    );
    expect(out.text.split("\n")).toHaveLength(text.split("\n").length);
  });

  it("preserves indentation and uses format-appropriate comment markers", () => {
    expect(redacted("  password: wintergarden", "yaml").text).toBe("  # [Stewart: secret redacted]");
    expect(redacted(" password=abc", "properties").text).toBe(" # [Stewart: secret redacted]");
    expect(redacted(" password=abc", "ini").text).toBe(" ; [Stewart: secret redacted]");
    expect(redacted('{"api_key":"x"}', "json").text).toBe("[Stewart: secret redacted]");
  });

  it("redacts an incomplete private-key block through available input", () => {
    const out = redacted("head\n-----BEGIN PRIVATE KEY-----\nabc\ntrailer", "unknown");
    expect(out.text).toBe("head\n[Stewart: secret redacted]\n[Stewart: secret redacted]\n[Stewart: secret redacted]");
  });

  it("is idempotent", () => {
    const once = redacted("password=abc\nkept", "env");
    expect(sanitizeText(once.text, "env")).toMatchObject({ status: "clean", text: once.text });
  });

  it("detects signatures, auth headers and URL credentials independently", () => {
    for (const text of [
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
      "postgres://admin:p4ssw0rd@db.local/app",
      "AKIAIOSFODNN7EXAMPLE",
      `ghp_${"a".repeat(36)}`,
    ]) {
      expect(sanitizeText(text).status).toBe("redacted");
    }
  });

  it("fails closed over the input budget without carrying original text", () => {
    const out = sanitizeText(`password=abc${"x".repeat(2_000_000)}`, "env");
    expect(out.status).toBe("uninspectable");
    expect(JSON.stringify(out)).not.toContain("abc");
  });
});

describe("inspectCall", () => {
  it("inspects decoded argument keys and nested string values", () => {
    const out = inspectCall({ outer: { api_key: "x" }, list: ["clean", "password=hunter2"] });
    expect(out.status).toBe("hit");
    expect(JSON.stringify(out)).not.toContain("hunter2");
    expect(JSON.stringify(out)).not.toContain("api_key");
  });

  it("accepts clean nested arguments", () => {
    expect(inspectCall({ path: "src/a.ts", nested: { count: 3 } }).status).toBe("clean");
  });

  it("fails closed beyond the structured traversal budget", () => {
    let v: unknown = "x";
    for (let i = 0; i < 80; i++) v = [v];
    expect(inspectCall({ v }).status).toBe("uninspectable");
  });
});
