import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/preact";
import { parse } from "yaml";
import type { AgentSummary, ChannelSummary, RoleSummary, SkillSummary } from "../src/bridge.js";
import { MockBridge } from "../src/bridge.js";
import { RolesSection } from "../src/rolesSection.js";
import { Store } from "../src/state.js";

afterEach(cleanup);

const agents: AgentSummary[] = [
  { id: "a1", channel: "c", model: "m" },
  { id: "a2", channel: "c", model: "m" },
];
const channels: ChannelSummary[] = [
  { id: "c", type: "openai-compatible", enabled: true, modelCaps: { m: { qualified: { agent: { passed: true, version: 2 } } } } },
];
const skills: SkillSummary[] = [{ id: "inspect", description: "d", body: "", version: 1, source: "shipped", edited: false, updateAvailable: false }];

const lastYaml = (bridge: MockBridge) => {
  const set = [...bridge.sent].reverse().find((m) => m.type === "config.set" && m.file === "roles.yaml") as { yaml: string } | undefined;
  return set?.yaml;
};

describe("role edit form", () => {
  it("writes the full role patch through config.set", () => {
    const bridge = new MockBridge();
    const store = new Store(bridge);
    let roles: RoleSummary[] = [{ id: "lead", enabled: true }];
    const { rerender } = render(<RolesSection store={store} roles={roles} agents={agents} channels={channels} skills={skills} />);
    const echo = () => {
      roles = (parse(lastYaml(bridge)!) as { items: RoleSummary[] }).items;
      rerender(<RolesSection store={store} roles={roles} agents={agents} channels={channels} skills={skills} />);
    };
    fireEvent.click(screen.getByText("Edit"));
    fireEvent.change(screen.getByLabelText("primary agent"), { target: { value: "a1" } });
    echo();
    fireEvent.change(screen.getByLabelText("secondary agent"), { target: { value: "a2" } });
    echo();
    fireEvent.input(screen.getByLabelText("tools (csv)"), { target: { value: "ReadFile, Search" } });
    echo();
    fireEvent.input(screen.getByLabelText("turnBudget"), { target: { value: "42" } });
    echo();
    fireEvent.click(screen.getByLabelText("inspect"));
    echo();
    expect(parse(lastYaml(bridge)!)).toEqual({
      version: 1,
      items: [{ id: "lead", enabled: true, agent: "a1", secondary: "a2", tools: ["ReadFile", "Search"], turnBudget: 42, skills: ["inspect"] }],
    });
  });

  it("lists only agents whose qualification passed at version >= 2", () => {
    const mk = (qa: { passed: boolean; version: number }): ChannelSummary[] => [
      { id: "c", type: "openai-compatible", enabled: true, modelCaps: { m: { qualified: { agent: qa, function: { passed: true, version: 2 } } } } },
    ];
    const opts = (ch: ChannelSummary[]) => {
      render(<RolesSection store={new Store(new MockBridge())} roles={[{ id: "lead", enabled: true }]} agents={agents} channels={ch} skills={[]} />);
      fireEvent.click(screen.getByText("Edit"));
      const names = [...(screen.getByLabelText("primary agent") as HTMLSelectElement).options].map((o) => o.value).filter(Boolean);
      cleanup();
      return names;
    };
    expect(opts(mk({ passed: true, version: 2 }))).toEqual(["a1", "a2"]);
    expect(opts(mk({ passed: false, version: 2 }))).toEqual([]);
    expect(opts(mk({ passed: true, version: 1 }))).toEqual([]);
  });

  it("empty candidates leave only the blank option and a disabled secondary", () => {
    const bridge = new MockBridge();
    const store = new Store(bridge);
    render(<RolesSection store={store} roles={[{ id: "lead", enabled: true }]} agents={[]} channels={[]} skills={[]} />);
    const sent = bridge.sent.length;
    fireEvent.click(screen.getByText("Edit"));
    expect(screen.getByText("No agent is qualified as agent: run Qualify in Setup.")).toBeTruthy();
    const primary = screen.getByLabelText("primary agent") as HTMLSelectElement;
    const secondary = screen.getByLabelText("secondary agent") as HTMLSelectElement;
    expect([...primary.options].map((o) => o.value)).toEqual([""]);
    expect(primary.disabled).toBe(false);
    expect([...secondary.options].map((o) => o.value)).toEqual([""]);
    expect(secondary.disabled).toBe(true);
    expect(bridge.sent).toHaveLength(sent);
  });
});
