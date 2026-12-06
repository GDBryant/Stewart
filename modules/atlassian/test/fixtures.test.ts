// D19 guard: fixtures must be sanitized — only example.atlassian.net, no gravatar hashes, no avatarUrls.
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const dir = resolve(import.meta.dirname, "fixtures");

async function fixtureTexts(): Promise<{ name: string; text: string }[]> {
  const names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  const out: { name: string; text: string }[] = [];
  for (const n of names) out.push({ name: n, text: await readFile(resolve(dir, n), "utf8") });
  return out;
}

describe("fixtures are sanitized (D19)", () => {
  it("every fixture parses as JSON", async () => {
    for (const { name, text } of await fixtureTexts()) {
      expect(() => JSON.parse(text), name).not.toThrow();
    }
  });

  it("only hosts example.atlassian.net", async () => {
    const hosts = new Set<string>();
    for (const { text } of await fixtureTexts()) {
      for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.add(m[1]!.toLowerCase());
    }
    for (const h of hosts) expect(h, `unexpected host ${h}`).toBe("example.atlassian.net");
  });

  it("contains no gravatar or avatarUrls", async () => {
    for (const { name, text } of await fixtureTexts()) {
      expect(text.toLowerCase(), `${name}: gravatar`).not.toContain("gravatar");
      expect(text, `${name}: avatarUrls`).not.toContain("avatarUrls");
    }
  });
});
