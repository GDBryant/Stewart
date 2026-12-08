// ASD-8 follow-up create preflight. Fixtures mirror the live altron.atlassian.net responses (2026-12-08) for project ASD.
import { describe, expect, it } from "vitest";
import { streamOf, type Fetcher } from "@stewart/kernel";
import { AtlassianClient, AtlassianError, inferIssueType, listCreatableTypes, resolveCreateIssueType, unfillableFields } from "../src/api.js";

const SITE = "https://example.atlassian.net";
const TYPES_URL = `${SITE}/rest/api/3/issue/createmeta/ASD/issuetypes?startAt=0`;
const fieldsUrl = (id: string) => `${SITE}/rest/api/3/issue/createmeta/ASD/issuetypes/${id}?startAt=0`;

const t = (id: string, name: string, subtask = false) => ({ id, name, subtask, hierarchyLevel: 0, scope: { type: "PROJECT" } });
const LIVE_TYPES = { startAt: 0, maxResults: 50, total: 5, issueTypes: [t("11947", "Subtask", true), t("11948", "Epic"), t("11949", "Story"), t("11950", "Bug"), t("11951", "Task")] };
const f = (key: string, name: string, required: boolean, hasDefaultValue = false) => ({ key, name, required, hasDefaultValue });
const LIVE_FIELDS = { startAt: 0, maxResults: 50, total: 5, fields: [f("summary", "Summary", true), f("issuetype", "Issue Type", true), f("project", "Project", true), f("reporter", "Reporter", true, true), f("labels", "Labels", false)] };
const SPRING_404 = { type: "about:blank", title: "Not Found", status: 404, detail: "No endpoint GET /rest/api/3/issue/createmeta/ASD.", instance: "/rest/api/3/issue/createmeta/ASD" };

type Routes = Record<string, { status?: number; body: unknown }>;
function client(routes: Routes, calls: string[] = []): AtlassianClient {
  const fetch: Fetcher = async (url) => {
    calls.push(url);
    const r = routes[url];
    if (!r) return { status: 404, headers: {}, body: streamOf([JSON.stringify(SPRING_404)]) };
    return { status: r.status ?? 200, headers: {}, body: streamOf([JSON.stringify(r.body)]) };
  };
  return new AtlassianClient({ fetch, siteRef: "example.atlassian.net", auth: () => "Basic eA==" });
}
const live: Routes = { [TYPES_URL]: { body: LIVE_TYPES }, [fieldsUrl("11949")]: { body: LIVE_FIELDS }, [fieldsUrl("11950")]: { body: LIVE_FIELDS } };

describe("inferIssueType", () => {
  it("is Bug when the text mentions bug/bugs as a whole word, any case", () => {
    expect(inferIssueType("Fix: stuck card\n## Bug\nafter a plan")).toBe("Bug");
    expect(inferIssueType("two BUGS here")).toBe("Bug");
  });
  it("is Story otherwise — including substrings like debug", () => {
    expect(inferIssueType("add a debugging panel")).toBe("Story");
    expect(inferIssueType("")).toBe("Story");
  });
});

describe("listCreatableTypes", () => {
  it("reads the live createmeta issuetypes list and drops sub-tasks", async () => {
    const types = await listCreatableTypes(client(live), "ASD");
    expect(types.map((x) => x.name)).toEqual(["Epic", "Story", "Bug", "Task"]);
    expect(types[1]).toEqual({ id: "11949", name: "Story" });
  });
  it("follows pagination until total is reached", async () => {
    const calls: string[] = [];
    const routes: Routes = {
      [TYPES_URL]: { body: { total: 2, issueTypes: [t("1", "Story")] } },
      [`${SITE}/rest/api/3/issue/createmeta/ASD/issuetypes?startAt=1`]: { body: { total: 2, issueTypes: [t("2", "Bug")] } },
    };
    expect((await listCreatableTypes(client(routes, calls), "ASD")).map((x) => x.name)).toEqual(["Story", "Bug"]);
    expect(calls).toHaveLength(2);
  });
  it("stops on an empty page and tolerates a missing list", async () => {
    expect(await listCreatableTypes(client({ [TYPES_URL]: { body: { total: 9 } } }), "ASD")).toEqual([]);
  });
  it("propagates a request failure", async () => {
    await expect(listCreatableTypes(client({}), "ASD")).rejects.toBeInstanceOf(AtlassianError);
  });
});

describe("unfillableFields", () => {
  it("is empty for the live Story fields (summary/issuetype/project supplied, reporter defaulted)", async () => {
    expect(await unfillableFields(client(live), "ASD", "11949")).toEqual([]);
  });
  it("names required fields with no default that the tool cannot supply", async () => {
    const body = { total: 2, fields: [f("summary", "Summary", true), f("customfield_10010", "Team", true), f("components", "Components", true, true)] };
    expect(await unfillableFields(client({ [fieldsUrl("1")]: { body } }), "ASD", "1")).toEqual(["Team"]);
  });
});

describe("resolveCreateIssueType", () => {
  it("keeps a named type as the server spells it (source createmeta)", async () => {
    await expect(resolveCreateIssueType(client(live), "asd", { issuetype: " story ", text: "x" })).resolves.toEqual({ issuetype: "Story", unfillable: [], source: "createmeta" });
  });
  it("defaults to Story when omitted and the text has no 'bug'", async () => {
    expect(await resolveCreateIssueType(client(live), "ASD", { text: "Add dark mode" })).toMatchObject({ issuetype: "Story", source: "createmeta" });
  });
  it("infers Bug when omitted and the text mentions bug", async () => {
    expect(await resolveCreateIssueType(client(live), "ASD", { text: "Crash\n## Bug\nboom" })).toMatchObject({ issuetype: "Bug" });
  });
  it("an explicit type wins over the heuristic", async () => {
    expect(await resolveCreateIssueType(client(live), "ASD", { issuetype: "Task", text: "a bug" })).toMatchObject({ issuetype: "Task" });
  });
  it("falls back to Task, then the first type, when the inferred type is absent", async () => {
    const noStory = { [TYPES_URL]: { body: { total: 2, issueTypes: [t("1", "Task"), t("2", "Epic")] } }, [fieldsUrl("1")]: { body: { total: 0, fields: [] } }, [fieldsUrl("2")]: { body: { total: 0, fields: [] } } };
    expect((await resolveCreateIssueType(client(noStory), "ASD", { text: "x" })).issuetype).toBe("Task");
    const noTask = { [TYPES_URL]: { body: { total: 1, issueTypes: [t("2", "Epic")] } }, [fieldsUrl("2")]: { body: { total: 0, fields: [] } } };
    expect((await resolveCreateIssueType(client(noTask), "ASD", { text: "x" })).issuetype).toBe("Epic");
  });
  it("rejects a named type the project lacks (and sub-tasks), listing the valid ones", async () => {
    const e = await resolveCreateIssueType(client(live), "ASD", { issuetype: "Subtask", text: "x" }).catch((x) => x);
    expect(e).toBeInstanceOf(AtlassianError);
    expect(String(e.message)).toContain("issuetype 'Subtask' is not available for project ASD. Valid types: Epic, Story, Bug, Task.");
  });
  it("reports unfillable required fields of the chosen type", async () => {
    const routes = { ...live, [fieldsUrl("11949")]: { body: { total: 1, fields: [f("customfield_1", "Team", true)] } } };
    expect((await resolveCreateIssueType(client(routes), "ASD", { text: "x" })).unfillable).toEqual(["Team"]);
  });

  describe("no readable type list → Story, or Bug when the text mentions bug (never empty)", () => {
    it.each([[404, SPRING_404], [403, { errorMessages: ["denied"] }], [500, "boom"]])("on HTTP %i", async (status, body) => {
      const c = client({ [TYPES_URL]: { status, body } });
      await expect(resolveCreateIssueType(c, "ASD", { text: "Add dark mode" })).resolves.toEqual({ issuetype: "Story", unfillable: [], source: "fallback" });
      expect((await resolveCreateIssueType(c, "ASD", { text: "a bug report" })).issuetype).toBe("Bug");
    });
    it("on an empty type list", async () => {
      expect(await resolveCreateIssueType(client({ [TYPES_URL]: { body: { total: 0, issueTypes: [] } } }), "ASD", { text: "x" })).toMatchObject({ issuetype: "Story", source: "fallback" });
    });
    it("uses an explicit name as given", async () => {
      expect((await resolveCreateIssueType(client({}), "ASD", { issuetype: "Task", text: "x" })).issuetype).toBe("Task");
    });
  });

  it("still lets the create proceed when only the per-type fields lookup fails", async () => {
    const routes: Routes = { [TYPES_URL]: { body: LIVE_TYPES } };
    expect(await resolveCreateIssueType(client(routes), "ASD", { text: "x" })).toEqual({ issuetype: "Story", unfillable: [], source: "createmeta" });
  });
  it("does not swallow an auth failure", async () => {
    const c = client({ [TYPES_URL]: { status: 401, body: { errorMessages: ["bad creds"] } } });
    await expect(resolveCreateIssueType(c, "ASD", { text: "x" })).rejects.toMatchObject({ code: "NotAuthed" });
  });
});
