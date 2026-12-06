import { useEffect, useState } from "preact/hooks";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import type { AtlassianSiteStatus } from "../src/bridge.js";
import { MockBridge } from "../src/bridge.js";
import { Store } from "../src/state.js";
import { IntegrationsSection } from "../src/integrationsSection.js";

afterEach(cleanup);

const connected: AtlassianSiteStatus = { ref: "acme.atlassian.net", email: "u@example.com", displayName: "Conn User", state: "connected" };

/** App.tsx subscribes for the whole tree; the tests do the same around the section. */
function Harness({ store }: { store: Store }) {
  const [, setN] = useState(0);
  useEffect(() => store.subscribe(() => setN((n) => n + 1)), [store]);
  return <IntegrationsSection store={store} />;
}

function mk(sites: AtlassianSiteStatus[] = []) {
  const bridge = new MockBridge();
  const store = new Store(bridge);
  store.state.atlassianSites = sites;
  const r = render(<Harness store={store} />);
  return { bridge, store, ...r };
}

const sent = (bridge: MockBridge, type: string) => bridge.sent.find((m) => m.type === type);

describe("IntegrationsSection", () => {
  it("loads the status on mount and shows the connect form when no site is connected", () => {
    const { bridge } = mk([]);
    expect(sent(bridge, "integrations.atlassian.status")).toBeTruthy();
    expect(screen.getByText(/Site URL/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Connect/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a connected site with its displayName, email and a working Disconnect", () => {
    const { bridge } = mk([connected]);
    expect(screen.getByText("Conn User")).toBeTruthy();
    expect(screen.getByText("u@example.com")).toBeTruthy();
    expect(screen.getByText("connected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(sent(bridge, "integrations.atlassian.disconnect")).toEqual({ type: "integrations.atlassian.disconnect", siteRef: "acme.atlassian.net" });
  });

  it("warns a rejected-token site to replace the token", () => {
    mk([{ ...connected, state: "not_authenticated" }]);
    expect(screen.getByText(/token rejected/)).toBeTruthy();
  });

  it("connects with the entered token, then clears the token input", () => {
    const { bridge } = mk([]);
    fireEvent.input(screen.getByPlaceholderText(/your-site/), { target: { value: "https://acme.atlassian.net" } });
    fireEvent.input(screen.getByPlaceholderText(/you@/), { target: { value: "u@example.com" } });
    const pass = screen.getByPlaceholderText(/paste API token/);
    fireEvent.input(pass, { target: { value: "tok-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    const m = sent(bridge, "integrations.atlassian.connect");
    expect(m).toEqual({ type: "integrations.atlassian.connect", site: "https://acme.atlassian.net", email: "u@example.com", token: "tok-1" });
    expect(pass).toHaveProperty("value", "");
  });

  it("shows a connect failure as an inline error and keeps the form usable", () => {
    const { bridge } = mk([]);
    act(() => bridge.inbound({ type: "integrations.atlassian.connect.result", ok: false, error: "Atlassian token rejected or expired (401)" }));
    expect(screen.getByText(/401/)).toBeTruthy();
  });

  it("import from .env pre-fills site/email, replaces the token input with a marker, and Connect sends tokenFrom:'env'", () => {
    const { bridge } = mk([]);
    fireEvent.click(screen.getByRole("button", { name: /Import from .env/ }));
    expect(sent(bridge, "integrations.atlassian.readEnv")).toBeTruthy();
    act(() => bridge.inbound({ type: "integrations.atlassian.readEnv.result", found: true, site: "https://acme.atlassian.net", email: "u@example.com", hasToken: true }));
    expect(screen.getByText("token from .env")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(sent(bridge, "integrations.atlassian.connect")).toEqual({ type: "integrations.atlassian.connect", site: "https://acme.atlassian.net", email: "u@example.com", tokenFrom: "env" });
  });

  it("import reports missing variables and refuses to connect without a token", () => {
    const { bridge } = mk([]);
    fireEvent.click(screen.getByRole("button", { name: /Import from .env/ }));
    act(() => bridge.inbound({ type: "integrations.atlassian.readEnv.result", found: true, site: "https://acme.atlassian.net", hasToken: false, missing: ["ATLASSIAN_API_EMAIL", "ATLASSIAN_API_KEY"] }));
    expect(screen.getByText(/missing: ATLASSIAN_API_EMAIL, ATLASSIAN_API_KEY/)).toBeTruthy();
    expect(screen.queryByText("token from .env")).toBeNull();
  });

  it("import with no .env shows the no-file note", () => {
    const { bridge } = mk([]);
    fireEvent.click(screen.getByRole("button", { name: /Import from .env/ }));
    act(() => bridge.inbound({ type: "integrations.atlassian.readEnv.result", found: false, hasToken: false }));
    expect(screen.getByText(/No .env with ATLASSIAN_\* variables found/)).toBeTruthy();
  });

  it("never posts a token value to the host (hasToken is all it learns from readEnv)", () => {
    const { bridge } = mk([]);
    fireEvent.click(screen.getByRole("button", { name: /Import from .env/ }));
    act(() => bridge.inbound({ type: "integrations.atlassian.readEnv.result", found: true, site: "s", email: "e", hasToken: true }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    for (const m of bridge.sent) {
      if (m.type.startsWith("integrations.atlassian") && m.type !== "integrations.atlassian.connect") {
        expect(JSON.stringify(m)).not.toMatch(/"token"\s*:\s*"/);
      }
    }
    // the env token never goes back out: connect carries only tokenFrom
    expect(sent(bridge, "integrations.atlassian.connect")).toEqual({ type: "integrations.atlassian.connect", site: "s", email: "e", tokenFrom: "env" });
  });
});
