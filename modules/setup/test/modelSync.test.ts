import { describe, expect, it } from "vitest";
import type { AgentDef, RoleDef } from "@stewart/config";
import { agentIdBase, applyDecisions, billingFor, diffModels, mintAgent, planRefreshCaps, staleWhen, uniqueAgentId } from "../src/modelSync.js";
import { CONFORMANCE_VERSION } from "../src/conformanceShared.js";

const agent = (id: string, channel: string, model: string): AgentDef => ({ id, channel, model, effort: "medium" });
const role = (id: string, o: { agent?: string; secondary?: string } = {}): RoleDef =>
  ({ id, enabled: true, kind: "agent", skills: [], tools: [], writePaths: [], turnBudget: 25, ...o }) as RoleDef;

describe("diffModels", () => {
  it("reports listed models without agents as added and unlisted agent models as gone", () => {
    const agents = [agent("a1", "c1", "m1"), agent("a2", "c1", "m2"), agent("a3", "c2", "m9")];
    const roles = [role("lead", { agent: "a2" }), role("helper", { secondary: "a2" }), role("other", { agent: "a3" })];
    const d = diffModels(agents, roles, [{ id: "c1", type: "ollama", models: ["m1", "m3"] }]);
    expect(d.added).toEqual([{ channel: "c1", model: "m3", channelType: "ollama" }]);
    expect(d.gone.map((g) => g.agent.id)).toEqual(["a2"]);
    expect(d.gone[0].roles.sort()).toEqual(["helper", "lead"]);
  });

  it("never marks agents on unlisted (unreachable) channels as gone", () => {
    const d = diffModels([agent("a1", "c1", "m1"), agent("a2", "c2", "m2")], [], [{ id: "c1", type: "ollama", models: ["m1"] }]);
    expect(d.gone).toEqual([]);
    expect(d.added).toEqual([]);
  });

  it("treats extraModels merged into the list as present", () => {
    const d = diffModels([agent("a1", "c1", "extra")], [], [{ id: "c1", type: "ollama", models: ["extra"] }]);
    expect(d.gone).toEqual([]);
  });

  it("counts a model on a different channel as new", () => {
    const d = diffModels([agent("a1", "c1", "m1")], [], [{ id: "c2", type: "openai-compatible", models: ["m1"] }]);
    expect(d.added).toEqual([{ channel: "c2", model: "m1", channelType: "openai-compatible" }]);
  });
});

describe("planRefreshCaps", () => {
  const listed = [{ id: "c1", type: "ollama", models: ["m1", "m3"] }, { id: "c2", type: "openai-compatible", models: ["m2"] }];

  it("plans a pair per agent model on a reachable channel, deduped in first-seen order", () => {
    const agents = [agent("a1", "c1", "m1"), agent("a2", "c1", "m1"), agent("a3", "c2", "m2"), agent("a4", "c1", "m3")];
    expect(planRefreshCaps(agents, listed)).toEqual([
      { channel: "c1", model: "m1" },
      { channel: "c2", model: "m2" },
      { channel: "c1", model: "m3" },
    ]);
  });

  it("skips agents on unreachable channels and on models no longer listed", () => {
    const agents = [agent("a1", "c9", "m1"), agent("a2", "c1", "m9")];
    expect(planRefreshCaps(agents, listed)).toEqual([]);
  });

  it("is empty when there are no agents or no listed channels", () => {
    expect(planRefreshCaps([agent("a1", "c1", "m1")], [])).toEqual([]);
    expect(planRefreshCaps([], listed)).toEqual([]);
  });
});

describe("staleWhen", () => {
  const ch = (model: string, caps: Record<string, unknown>): { id: string; modelCaps?: Record<string, Record<string, unknown>> } => ({
    id: "c1",
    modelCaps: { [model]: caps },
  });

  it("is stale when there is no qualified agent record", () => {
    expect(staleWhen(ch("m1", {}), "m1")).toBe(true);
    expect(staleWhen(ch("m1", { function: { passed: true, at: 1, version: CONFORMANCE_VERSION } }), "m1")).toBe(true);
  });

  it("is stale when the record failed or predates the current conformance version", () => {
    expect(staleWhen(ch("m1", { qualified: { agent: { passed: false, at: 1, version: CONFORMANCE_VERSION } } }), "m1")).toBe(true);
    expect(staleWhen(ch("m1", { qualified: { agent: { passed: true, at: 1, version: CONFORMANCE_VERSION - 1 } } }), "m1")).toBe(true);
  });

  it("is fresh for a passing current-version record regardless of its date", () => {
    expect(staleWhen(ch("m1", { qualified: { agent: { passed: true, at: 1, version: CONFORMANCE_VERSION } } }), "m1")).toBe(false);
  });
});

describe("mintAgent", () => {
  it("sanitizes the model into the id and dedupes with a numeric suffix", () => {
    expect(agentIdBase("c1", "big:32b-q4_K/M")).toBe("c1-big-32b-q4_K-M");
    expect(uniqueAgentId("c1-m", (id) => id === "c1-m" || id === "c1-m-2")).toBe("c1-m-3");
  });

  it("mints a priced agent when the catalog reports a price", () => {
    const a = mintAgent({ channel: "c1", model: "m:1", channelType: "openai-compatible", price: { inPerMTok: 1.25 }, taken: () => false });
    expect(a).toMatchObject({ id: "c1-m-1", channel: "c1", model: "m:1", effort: "medium", billing: "priced", price: { inPerMTok: 1.25, outPerMTok: 1.25 } });
  });

  it("derives billing from channel type when unpriced", () => {
    expect(billingFor("ollama", undefined)).toBe("free");
    expect(billingFor("claude-cli", undefined)).toBe("reported");
    expect(billingFor("openai-compatible", undefined)).toBe("unmetered");
    expect(billingFor("openai-compatible", 0)).toBe("free");
    const a = mintAgent({ channel: "c1", model: "m", channelType: "claude-cli", taken: () => false });
    expect(a).toMatchObject({ billing: "reported", costs: true });
  });

  it("mints an unmetered agent when the catalog carries a window but no price", () => {
    // Live /models entry with context_length but no pricing: the catalog surface drops the
    // absent price, so the agent is unmetered with no price field — never billed free on a zero.
    const a = mintAgent({ channel: "c1", model: "m", channelType: "openai-compatible", price: { inPerMTok: undefined, outPerMTok: undefined }, taken: () => false });
    expect(a.billing).toBe("unmetered");
    expect(a.price).toBeUndefined();
  });
});

describe("applyDecisions", () => {
  const docs = {
    agents: [{ id: "a1" }, { id: "a2", custom: "keep" }],
    roles: [{ id: "lead", agent: "a2", secondary: "a1" }, { id: "helper", agent: "a3" }],
    channels: [{ id: "c1", enabled: true, baseUrl: "http://x" }, { id: "c2", enabled: true }],
  };

  it("removes agents, appends new ones and unbinds roles while keeping other fields", () => {
    const r = applyDecisions(docs, { addAgents: [{ id: "a9", channel: "c1", model: "m3" }], removeAgents: new Set(["a2"]) });
    expect(r.changed).toBe(true);
    expect(r.agents.map((a) => a.id)).toEqual(["a1", "a9"]);
    const lead = r.roles.find((x) => x.id === "lead")!;
    expect(lead.agent).toBe("a1"); // surviving secondary promoted
    expect(lead.secondary).toBeUndefined();
    expect(r.roles.find((x) => x.id === "helper")!.agent).toBe("a3");
    expect(docs.agents).toHaveLength(2);
  });

  it("disables and removes channels", () => {
    const r = applyDecisions(docs, { disableChannels: new Set(["c1"]), removeChannels: new Set(["c2"]) });
    expect(r.channels).toEqual([{ id: "c1", enabled: false, baseUrl: "http://x" }]);
  });

  it("resets roles by the promote rule: secondary survives → promoted, else unbound", () => {
    const roles = [
      { id: "promoted", agent: "a2", secondary: "a1", extra: "keep" }, // → agent: a1, other fields kept
      { id: "dropped", agent: "a1", secondary: "a2" }, // secondary removed → dropped
      { id: "unbound", agent: "a2" }, // nothing to promote → unbound
      { id: "both", agent: "a2", secondary: "a3" }, // both gone → unbound
    ];
    const r = applyDecisions({ agents: [{ id: "a1" }], roles, channels: [] }, { removeAgents: new Set(["a2", "a3"]) });
    expect(r.roles.find((x) => x.id === "promoted")).toEqual({ id: "promoted", agent: "a1", extra: "keep" });
    expect(r.roles.find((x) => x.id === "dropped")).toEqual({ id: "dropped", agent: "a1" });
    expect(r.roles.find((x) => x.id === "unbound")).toEqual({ id: "unbound" });
    expect(r.roles.find((x) => x.id === "both")).toEqual({ id: "both" });
  });

  it("keeps a legacy chain consistent so migration cannot resurrect a removed agent", () => {
    const roles = [
      { id: "lead", agent: "a2", chain: ["a2", "a1"] }, // head removed → tail promotes to agent
      { id: "helper", chain: ["a2", "a1"] }, // same, agent sourced from chain head
      { id: "solo", chain: ["a2"] }, // head removed, no tail → unbound
      { id: "tail", agent: "a1", chain: ["a1", "a2"] }, // tail is the chain-sourced secondary → whole chain dropped
      { id: "sec", chain: ["a1", "a2", "a3"] }, // same; agent materialized so it survives the chain drop
      { id: "filt", agent: "a1", chain: ["a1", "a9", "a2"] }, // live first tail stays secondary; dead inert tail filtered
      { id: "keep", agent: "a1", chain: ["stale"] }, // untouched → identity
      { id: "stale", agent: "a1", chain: ["a2", "a1", "a9"] }, // stale head → chain dropped, not filtered
    ];
    const r = applyDecisions({ agents: [{ id: "a1" }], roles, channels: [] }, { removeAgents: new Set(["a2"]) });
    expect(r.roles.find((x) => x.id === "lead")).toEqual({ id: "lead", agent: "a1" });
    expect(r.roles.find((x) => x.id === "helper")).toEqual({ id: "helper", agent: "a1" });
    expect(r.roles.find((x) => x.id === "solo")).toEqual({ id: "solo" });
    expect(r.roles.find((x) => x.id === "tail")).toEqual({ id: "tail", agent: "a1" });
    expect(r.roles.find((x) => x.id === "sec")).toEqual({ id: "sec", agent: "a1" });
    expect(r.roles.find((x) => x.id === "filt")).toEqual({ id: "filt", agent: "a1", chain: ["a1", "a9"] });
    expect(r.roles.find((x) => x.id === "keep")).toBe(roles[6]);
    expect(r.roles.find((x) => x.id === "stale")).toEqual({ id: "stale", agent: "a1" });
  });

  it("reports unchanged when decisions touch nothing", () => {
    const r = applyDecisions(docs, {});
    expect(r.changed).toBe(false);
    expect(r.agents).toEqual(docs.agents);
  });
});
