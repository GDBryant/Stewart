import { describe, expect, it } from "vitest";
import { sanitizeText } from "../src/api.js";

const status = (t: string, f: Parameters<typeof sanitizeText>[1] = "unknown") => sanitizeText(t, f).status;

describe("key recognition", () => {
  it("keeps PWD and OLDPWD clean but redacts DB_PWD", () => {
    expect(status("PWD=/home/dev\nOLDPWD=/tmp\n", "env")).toBe("clean");
    expect(status("DB_PWD=hunter2\n", "env")).toBe("redacted");
  });
  it("exempts pagination-style tokens but not access tokens or csrf secrets", () => {
    expect(status('nextPageToken = "abc123"', "source")).toBe("clean");
    expect(status('access_token = "abc123"', "source")).toBe("redacted");
    expect(status('csrf_secret = "abc123"', "source")).toBe("redacted");
  });
  it("redacts spaced free-text assignments and CLI flags", () => {
    expect(status("password = letmein")).toBe("redacted");
    expect(status("mysql --password=abc123")).toBe("redacted");
    expect(status("run --db-password=abc123")).toBe("redacted");
  });
});

describe("value boundaries", () => {
  it("does not read the next YAML line as an empty value", () => {
    expect(status("password:\nusername: bob\n", "yaml")).toBe("clean");
  });
  it("ends an unterminated quote at the line end", () => {
    const r = sanitizeText('password = "abc\nline2\nline3', "unknown");
    expect(r.status === "redacted" && r.text).toBe("[Stewart: secret redacted]\nline2\nline3");
  });
});

describe("bounded cost", () => {
  const big = (unit: string, n: number) => unit.repeat(n);
  it.each([
    ["dashes", big("a-", 1_000_000)],
    ["dots", big("a.", 1_000_000)],
    ["colons", big("a:", 900_000)],
    ["quotes", big('password="', 150_000)],
    ["env lines", big("DB_PASSWORD=x1\n", 130_000)],
  ])("finishes %s input quickly", (_n, text) => {
    const t = Date.now();
    const r = sanitizeText(text, "env");
    expect(["clean", "redacted", "uninspectable"]).toContain(r.status);
    expect(Date.now() - t).toBeLessThan(5000);
  });
  it("rejects oversized input without output text", () => {
    expect(sanitizeText("x".repeat(2_000_001))).toEqual({ status: "uninspectable", reason: expect.any(String) });
  });
});
