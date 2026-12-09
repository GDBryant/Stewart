// Credentials: verify-before-save connect, memory-first, disconnect cleanup, 401 flip, skip memory.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { streamOf, type Fetcher } from "@stewart/kernel";
import { AtlassianCredentials, AtlassianError } from "../src/api.js";

const SITE = "https://example.atlassian.net";
const fx = (n: string) => readFileSync(resolve(import.meta.dirname, `fixtures/${n}`), "utf8");

interface Env {
  creds: AtlassianCredentials;
  secrets: Map<string, string>;
  redacted: Map<string, string>;
  saved: { sites: { site: string; email: string }[] }[];
}

function env(own: string | null = fx("myself.json")): Env {
  const secrets = new Map<string, string>();
  const redacted = new Map<string, string>();
  const saved: { sites: { site: string; email: string }[] }[] = [];
  const fetch: Fetcher = async (url, init) => {
    if (url === `${SITE}/rest/api/3/myself`) {
      if (init.headers?.Authorization === "Basic eW91QDpkb29B") return { status: 401, headers: {}, body: streamOf(["Client must be authenticated to access this resource."]) };
      return { status: 200, headers: {}, body: streamOf([own ?? ""]) };
    }
    throw new Error(`unexpected ${url}`);
  };
  const creds = new AtlassianCredentials({
    fetch,
    secretValues: { set: (k, v) => void redacted.set(k, v), delete: (k) => void redacted.delete(k) },
    saveSites: async (sites) => { saved.push({ sites }); },
  });
  return { creds, secrets, redacted, saved };
}

function secretPort(m: Map<string, string>) {
  return {
    get: async (k: string) => m.get(k),
    set: async (k: string, v: string) => { m.set(k, v); },
    delete: async (k: string) => { m.delete(k); },
  };
}

describe("connect", () => {
  it("verifies via myself, then persists token, redaction values and site row", async () => {
    const e = env();
    const r = await e.creds.connect({ site: "example.atlassian.net", email: "you@", token: "tok" }, secretPort(e.secrets));
    expect(r).toMatchObject({ ref: "example.atlassian.net", email: "you@", displayName: "Example User" });
    expect(e.secrets.get("atlassian:example.atlassian.net:token")).toBe("tok");
    expect(e.redacted.get("atlassian:example.atlassian.net:token")).toBe("tok");
    expect(e.redacted.get("atlassian:example.atlassian.net:basic")).toBe(Buffer.from("you@:tok").toString("base64"));
    expect(e.saved.at(-1)).toEqual({ sites: [{ site: "example.atlassian.net", email: "you@" }] });
    expect(e.creds.status()).toEqual([expect.objectContaining({ ref: "example.atlassian.net", state: "connected", displayName: "Example User" })]);
  });

  it("a failed myself saves nothing and cleans the temporary redaction entries", async () => {
    const e = env();
    await expect(e.creds.connect({ site: "example.atlassian.net", email: "you@", token: "dooA" }, secretPort(e.secrets)))
      .rejects.toMatchObject({ code: "NotAuthed" });
    expect(e.secrets.has("atlassian:example.atlassian.net:token")).toBe(false);
    expect(e.redacted.size).toBe(0);
    expect(e.saved).toHaveLength(0);
  });

  it("reconnect failure keeps the previous redaction entries", async () => {
    const e = env(); // env fetcher: first call 200, subsequent myself 401 (Basic you@:dooA)
    e.secrets.set("atlassian:example.atlassian.net:token", "dooA");
    await e.creds.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }], secretPort(e.secrets));
    await expect(e.creds.connect({ site: "example.atlassian.net", email: "you@", token: "dooA" }, secretPort(e.secrets)))
      .rejects.toMatchObject({ code: "NotAuthed" });
    expect(e.redacted.get("atlassian:example.atlassian.net:token")).toBe("dooA");
  });

  it("refuses empty email/token and invalid sites before any network call", async () => {
    const e = env();
    await expect(e.creds.connect({ site: "example.atlassian.net", email: " ", token: "t" }, secretPort(e.secrets))).rejects.toThrow(/email/);
    await expect(e.creds.connect({ site: "example.atlassian.net", email: "a@b", token: " " }, secretPort(e.secrets))).rejects.toThrow(/token/);
    await expect(e.creds.connect({ site: "evil.example.com", email: "a@b", token: "t" }, secretPort(e.secrets))).rejects.toMatchObject({ code: "InvalidSite" });
  });

  it("clearSkipped clears only the named session", () => {
    const e = env();
    e.creds.markSkipped("s1");
    e.creds.markSkipped("s2");
    e.creds.clearSkipped("s1");
    expect(e.creds.isSkipped("s1")).toBe(false);
    expect(e.creds.isSkipped("s2")).toBe(true);
  });

  it("connect clears the per-session skip memory", async () => {
    const e = env();
    e.creds.markSkipped("s1");
    await e.creds.connect({ site: "example.atlassian.net", email: "you@", token: "tok" }, secretPort(e.secrets));
    expect(e.creds.isSkipped("s1")).toBe(false);
  });
});

describe("syncFromConfig (memory-first)", () => {
  it("loads stored tokens into memory without network and sets state", async () => {
    const e = env(null);
    e.secrets.set("atlassian:example.atlassian.net:token", "stored");
    await e.creds.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }], secretPort(e.secrets));
    expect(e.creds.status()).toEqual([expect.objectContaining({ state: "connected" })]);
    expect(e.redacted.get("atlassian:example.atlassian.net:token")).toBe("stored");
  });

  it("site without a stored token is not_authenticated; removed sites are dropped and unregistered", async () => {
    const e = env(null);
    e.secrets.set("atlassian:example.atlassian.net:token", "stored");
    await e.creds.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }], secretPort(e.secrets));
    await e.creds.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }, { site: "other.atlassian.net", email: "o@" }], secretPort(e.secrets));
    const st = e.creds.status();
    expect(st.find((s) => s.ref === "other.atlassian.net")!.state).toBe("not_authenticated");
    e.redacted.set("atlassian:example.atlassian.net:token", "old");
    await e.creds.syncFromConfig([], secretPort(e.secrets));
    expect(e.creds.status()).toEqual([]);
    expect(e.redacted.has("atlassian:example.atlassian.net:token")).toBe(false);
  });
});

describe("clientFor", () => {
  it("resolves the single connected site and flips it on 401", async () => {
    const e = env(); // env fetcher returns 401 for Basic eXVhIjpkb29A (you@:dooA)
    e.secrets.set("atlassian:example.atlassian.net:token", "dooA");
    await e.creds.syncFromConfig([{ site: "example.atlassian.net", email: "you@" }], secretPort(e.secrets));
    const { client, ref } = e.creds.clientFor();
    expect(ref).toBe("example.atlassian.net");
    await client.getJson("/rest/api/3/myself").catch(() => {});
    expect(e.creds.status()[0]!.state).toBe("not_authenticated");
  });

  it("requires site with multiple connected sites; refuses unknown and unconnected refs", async () => {
    const e = env(null);
    e.secrets.set("atlassian:example.atlassian.net:token", "t1");
    e.secrets.set("atlassian:other.atlassian.net:token", "t2");
    await e.creds.syncFromConfig([
      { site: "example.atlassian.net", email: "a@" },
      { site: "other.atlassian.net", email: "b@" },
    ], secretPort(e.secrets));
    expect(() => e.creds.clientFor()).toThrow(/Multiple Atlassian sites/);
    expect(() => e.creds.clientFor("ghost.atlassian.net")).toThrow(AtlassianError);
    expect(e.creds.clientFor("other.atlassian.net").ref).toBe("other.atlassian.net");
  });

  it("no site connected throws NotAuthed naming atlassian_connect", async () => {
    const e = env(null);
    expect(() => e.creds.clientFor()).toThrow(/atlassian_connect/);
  });
});

describe("disconnect", () => {
  it("removes memory, redaction, secret store and the settings row", async () => {
    const e = env();
    await e.creds.connect({ site: "example.atlassian.net", email: "you@", token: "tok" }, secretPort(e.secrets));
    await e.creds.disconnect("example.atlassian.net", secretPort(e.secrets));
    expect(e.creds.status()).toEqual([]);
    expect(e.secrets.has("atlassian:example.atlassian.net:token")).toBe(false);
    expect(e.redacted.size).toBe(0);
    expect(e.saved.at(-1)).toEqual({ sites: [] });
  });
});
