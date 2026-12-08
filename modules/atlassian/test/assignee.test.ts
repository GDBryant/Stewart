// Assignee resolution (live shape: altron user/assignable/search returns an array with accountId/accountType).
import { describe, expect, it } from "vitest";
import { streamOf, type Fetcher } from "@stewart/kernel";
import { AtlassianClient, AtlassianError, resolveAssigneeId } from "../src/api.js";

const SITE = "https://example.atlassian.net";
const ID = "712020:cd54ab6b-753a-42b4-9cc4-07983dda13ef";
const u = (accountId: string, displayName: string, extra: object = {}) => ({ accountId, displayName, accountType: "atlassian", active: true, ...extra });

function client(users: unknown, calls: string[] = [], status = 200): AtlassianClient {
  const fetch: Fetcher = async (url) => { calls.push(url); return { status, headers: {}, body: streamOf([JSON.stringify(users)]) }; };
  return new AtlassianClient({ fetch, siteRef: "example.atlassian.net", auth: () => "Basic eA==" });
}

describe("resolveAssigneeId", () => {
  it("passes an accountId through with no request", async () => {
    const calls: string[] = [];
    expect(await resolveAssigneeId(client([], calls), "ASD", ID)).toBe(ID);
    expect(await resolveAssigneeId(client([], calls), "ASD", "5b10ac8d82e05b22cc7d4ef5")).toBe("5b10ac8d82e05b22cc7d4ef5");
    expect(calls).toEqual([]);
  });
  it("searches the project's assignable users and returns the single match", async () => {
    const calls: string[] = [];
    expect(await resolveAssigneeId(client([u(ID, "Graham Bryant")], calls), "asd", "graham")).toBe(ID);
    expect(calls).toEqual([`${SITE}/rest/api/3/user/assignable/search?project=ASD&query=graham&maxResults=10`]);
  });
  it("prefers an exact display-name match over partial hits", async () => {
    expect(await resolveAssigneeId(client([u("a", "Ann Lee"), u(ID, "Ann")]), "ASD", "ann")).toBe(ID);
  });
  it("ignores app/inactive accounts", async () => {
    const users = [u("bot", "Ann Bot", { accountType: "app" }), u("old", "Ann Old", { active: false }), u(ID, "Ann New")];
    expect(await resolveAssigneeId(client(users), "ASD", "ann")).toBe(ID);
  });
  it("throws when nothing matches", async () => {
    const e = await resolveAssigneeId(client([]), "ASD", "nobody").catch((x) => x);
    expect(e).toBeInstanceOf(AtlassianError);
    expect(String(e.message)).toContain("assignee 'nobody' matches no assignable user in project ASD");
  });
  it("throws listing candidates when ambiguous", async () => {
    const e = await resolveAssigneeId(client([u("a", "Ann Lee"), u("b", "Ann Ray")]), "ASD", "ann").catch((x) => x);
    expect(String(e.message)).toContain("matches several users (Ann Lee, Ann Ray)");
  });
  it("tolerates a non-array body and propagates request failures", async () => {
    await expect(resolveAssigneeId(client({}), "ASD", "x")).rejects.toThrow(/no assignable user/);
    await expect(resolveAssigneeId(client({ errorMessages: ["no"] }, [], 403), "ASD", "x")).rejects.toBeInstanceOf(AtlassianError);
  });
});
