import { useEffect, useState } from "preact/hooks";
import { Fragment } from "preact";
import type { ComponentChildren } from "preact";
import type { Store } from "./state.js";
import { SetupWizard } from "./SetupWizard.js";
import type { ChannelSummary, AgentSummary, RoleSummary, SkillSummary, SettingsSummary, ConfigReply } from "./bridge.js";
import type { Field } from "./fields.js";
import { looksLikeKey } from "./fields.js";
import { ItemsSection } from "./items.js";
import { removalImpact } from "./removalImpact.js";
import { ChannelExtra } from "./channelExtra.js";
import { ChannelDot, channelColor } from "./channelColors.js";
import { AgentExtra, staleAgentPairs } from "./agentExtra.js";
import { RolesSection } from "./rolesSection.js";
import { SkillsSection } from "./skillsSection.js";
import { SecuritySection } from "./securitySection.js";
import { SettingsEditor } from "./settingsEditor.js";
import { QuestionCard } from "./MessageItem.js";
import { IntegrationsSection } from "./integrationsSection.js";
import { Spinner } from "./Busy.js";

export { looksLikeKey };

const CHANNEL_FIELDS: Field[] = [
  { key: "id", label: "id" },
  { key: "type", label: "type", kind: "select", options: ["openai-compatible", "ollama", "claude-cli"] },
  { key: "enabled", label: "enabled", kind: "bool" },
  { key: "baseUrl", label: "baseUrl", placeholder: "http://localhost:11434" },
  { key: "apiKey", label: "API key", kind: "secret", placeholder: "paste to store in IDE secrets (leave blank to keep)" },
  { key: "extraModels", label: "extraModels (csv)", kind: "list" },
  { key: "maxParallel", label: "maxParallel", kind: "number" },
  { key: "reasoning", label: "reasoning field", kind: "select", options: ["none", "reasoning_effort", "enable_thinking"] },
];
const AGENT_FIELDS: Field[] = [
  { key: "id", label: "id" },
  { key: "channel", label: "channel", kind: "select" },
  { key: "model", label: "model", kind: "model" },
  { key: "effort", label: "effort", kind: "select", options: ["low", "medium", "high", "max"] },
  { key: "temperature", label: "temperature", kind: "number" },
  { key: "billing", label: "billing", kind: "select", options: ["free", "reported", "priced", "unmetered"] },
  { key: "price.inPerMTok", label: "in $/MTok", kind: "number" },
  { key: "price.outPerMTok", label: "out $/MTok", kind: "number" },
];

export function modelsForChannel(
  channels: ChannelSummary[], tests: Record<string, { ok: boolean; models?: string[] }>, chId: string,
): string[] {
  const ch = channels.find((c) => c.id === chId);
  return [...new Set([...(tests[chId]?.ok ? tests[chId].models ?? [] : []), ...(ch?.extraModels ?? []), ...Object.keys(ch?.modelCaps ?? {})])];
}

function useAgentChannelTests(store: Store, active: SettingsTab, channels: ChannelSummary[] | undefined) {
  useEffect(() => {
    if (active !== "agents") return;
    for (const c of channels ?? []) if (c.enabled && !store.state.channelTest[c.id]) store.testChannel(c.id);
  }, [active, channels]);
}

/** Channel Remove always confirms, naming the agents it drops and the roles it resets. */
function channelRemoveMessage(id: string, agents: AgentSummary[], roles: RoleSummary[]): string {
  const hit = removalImpact("channel", id, agents, roles);
  const agentPart = hit.agents.length ? `removes ${hit.agents.length} agent${hit.agents.length === 1 ? "" : "s"} (${hit.agents.join(", ")})` : "removes no agents";
  const rolePart = hit.roles.length ? `; resets roles: ${hit.roles.join(", ")}` : "";
  return `Remove channel '${id}'? ${agentPart}${rolePart}.`;
}

function settingsData(cfg: NonNullable<ConfigReply["summary"]>): Pick<TabData, "channels" | "agents" | "roles" | "skills" | "settings"> {
  return {
    channels: cfg.channels ?? [],
    agents: cfg.agents ?? [],
    roles: cfg.roles ?? [],
    skills: cfg.skills ?? [],
    settings: cfg.settings ?? ({} as SettingsSummary),
  };
}

function SettingsErrors({ errors, lastError, dismissed, onDismiss }: { errors: string[]; lastError?: string; dismissed?: boolean; onDismiss(): void }) {
  if (!errors.length && !lastError) return null;
  return (
    <>
      {errors.length && !dismissed ? (
        <div class="card errors">
          <div class="errors-head">
            <span class="spacer" />
            <button class="small" title="Dismiss until the next reload" onClick={onDismiss}>Dismiss</button>
          </div>
          {errors.map((e, i) => <div key={i} class="fail">⚠ {e}</div>)}
        </div>
      ) : null}
      {lastError ? (
        <div class="card errors">
          <div class="fail">⚠ {lastError}</div>
        </div>
      ) : null}
    </>
  );
}

export function SettingsView({ store }: { store: Store }) {
  const cfg = store.state.config?.summary;
  const [active, setActive] = useState<SettingsTab>("channels");
  useAgentChannelTests(store, active, cfg?.channels);
  if (!cfg) {
    return (
      <div class="settings">
        <p class="hint">Loading config…</p>
        <button onClick={() => store.requestConfig()}>Reload</button>
      </div>
    );
  }
  const data = settingsData(cfg);
  const showWizard = store.state.wizardOpen ?? (data.channels.length === 0 && data.agents.length === 0);
  return (
    <div class="settings">
      <SettingsErrors errors={store.state.config?.errors ?? []} lastError={store.state.lastError} dismissed={store.state.warningsDismissed} onDismiss={() => store.dismissWarnings()} />
      {store.state.questions.map((q) => (
        <QuestionCard key={q.questionId} q={q} onAnswer={(a) => store.answer(q.questionId, a)} />
      ))}
      {store.state.refreshSummary ? <p class="hint">{store.state.refreshSummary}</p> : null}
      {showWizard ? <SetupWizard store={store} channels={data.channels} agents={data.agents} roles={data.roles} /> : null}
      <nav class="tabs">
        {SETTINGS_TABS.map((t) => (
          <button key={t} class={active === t ? "tab active" : "tab"} onClick={() => setActive(t)}>{t}</button>
        ))}
        <span class="spacer" />
        <button class="small" disabled={store.state.refreshBusy} aria-busy={store.state.refreshBusy} onClick={() => store.refreshModels()}>Refresh Agents</button>
        <button class="small" onClick={() => store.setWizardOpen(true)}>Run setup</button>
      </nav>
      <Fragment key={active}>{TAB_VIEWS[active]({ store, ...data })}</Fragment>
    </div>
  );
}

type SettingsTab = "channels" | "agents" | "roles" | "skills" | "settings" | "integrations";
const SETTINGS_TABS: SettingsTab[] = ["channels", "agents", "roles", "skills", "settings", "integrations"];

interface TabData {
  store: Store;
  channels: ChannelSummary[];
  agents: AgentSummary[];
  roles: RoleSummary[];
  skills: SkillSummary[];
  settings: SettingsSummary;
}

/** Above the agent list: re-run the (expensive) tools/context qualification suites for every agent with a stale record. */
function AgentsBulkBar({ store, channels, agents }: { store: Store; channels: ChannelSummary[]; agents: AgentSummary[] }) {
  const stale = staleAgentPairs(agents, channels);
  const toName = (k: string) => agents.find((a) => `${a.channel}:${a.model}` === k)?.id ?? k;
  const pending = store.state.qualPending ?? [];
  const busy = pending.length > 0;
  const done = store.state.qualDone;
  const fresh = !stale.length && !busy && !done;
  if (fresh) return null;
  const statusText = () => (busy ? `Re-qualifying ${store.state.qualRemaining ?? pending.length} of ${store.state.qualTotal ?? stale.length}… (${pending.map(toName).join(", ")})` : done?.length ? `Re-qualified: ${done.map(toName).join(", ")}` : "");
  const indicator = () => (busy ? <Spinner /> : done?.length ? <span class="hint">✓</span> : null);
  return (
    <div class="row">
      {indicator()}
      <span class="hint" role="status">
        {statusText()}
      </span>
      {stale.length > 0 ? (
        <button
          class="small"
          disabled={busy}
          title="Runs the tools and function qualification suites for each of these agents — several model requests each"
          onClick={() => store.requalifyAll(stale)}
        >
          {busy ? "Working…" : `Re-qualify ${stale.length} stale agent${stale.length === 1 ? "" : "s"}`}
        </button>
      ) : null}
    </div>
  );
}

const TAB_VIEWS: Record<SettingsTab, (d: TabData) => ComponentChildren> = {
  channels: ({ store, channels, agents, roles }) => (
    <ItemsSection<ChannelSummary>
      title="Channels" file="channels.yaml" items={channels} fields={CHANNEL_FIELDS} store={store}
      empty={{ id: "channel", type: "openai-compatible", enabled: true } as ChannelSummary}
      confirmRemove={(i) => channelRemoveMessage(i.id, agents, roles)}
      renderExtra={(i) => (
        <>
          {!i.enabled ? <span class="badge">disabled</span> : null}
        </>
      )}
      renderDetails={(i, st) => <ChannelExtra item={i} store={st} />}
      summarySkip={["enabled"]}
      lead={(i) => <ChannelDot channel={i.id} title={`Channel colour ${channelColor(i.id)}`} />}
    />
  ),
  agents: ({ store, channels, agents, roles }) => (
    <>
      <AgentsBulkBar store={store} channels={channels} agents={agents} />
      <ItemsSection<AgentSummary>
        title="Agents" file="agents.yaml" items={agents} store={store}
        fields={AGENT_FIELDS.map((f) => (f.key === "channel" ? { ...f, options: channels.map((c) => c.id) } : f))}
        modelsFor={(chId) => modelsForChannel(channels, store.state.channelTest, chId)}
        empty={{ id: "agent", channel: channels[0]?.id ?? "", model: "", effort: "medium" } as AgentSummary}
        confirmRemove={(i) => {
          const hit = removalImpact("agent", i.id, agents, roles);
          return hit.roles.length ? `Remove agent '${i.id}'? Resets roles: ${hit.roles.join(", ")}.` : undefined;
        }}
        renderExtra={(i, st) => <AgentExtra item={i} channels={channels} store={st} />}
      />
    </>
  ),
  roles: ({ store, roles, agents, channels, skills }) => (
    <RolesSection store={store} roles={roles} agents={agents} channels={channels} skills={skills} />
  ),
  skills: ({ store, skills }) => <SkillsSection store={store} skills={skills} />,
  settings: ({ store, settings, channels }) => (
    <>
      <SettingsEditor store={store} settings={settings} />
      <SecuritySection store={store} settings={settings} channels={channels} />
    </>
  ),
  integrations: ({ store }) => <IntegrationsSection store={store} />,
};
