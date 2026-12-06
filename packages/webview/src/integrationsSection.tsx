// Settings → Integrations: connect a Jira/Confluence Cloud site (spec §4.3).
// The webview never receives a token value — "Import from .env" only reports hasToken;
// a subsequent Connect sends tokenFrom:"env" and the core re-reads the variable itself (D15).
import { useEffect, useState } from "preact/hooks";
import type { Store } from "./state.js";
import type { AtlassianSiteStatus } from "./bridge.js";

function SiteRow({ site, busy, onDisconnect }: { site: AtlassianSiteStatus; busy: boolean; onDisconnect(): void }) {
  return (
    <div class="row">
      <span>{site.ref}</span>
      {site.displayName ? <span class="muted">{site.displayName}</span> : null}
      <span class="muted">{site.email}</span>
      {site.state === "not_authenticated" ? <span class="badge warn">token rejected — replace token</span> : <span class="badge ok">connected</span>}
      <button type="button" disabled={busy} onClick={onDisconnect}>Disconnect</button>
    </div>
  );
}

/** Connect form: local draft state; "Import from .env" pre-fills and swaps the token input for a marker. */
function ConnectForm({ store, busy }: { store: Store; busy: boolean }) {
  const [site, setSite] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [envImport, setEnvImport] = useState(false);
  const [envNote, setEnvNote] = useState("");
  const [importing, setImporting] = useState(false);
  const env = store.state.atlassianEnv;

  // An import result arrived while the import was in flight: pre-fill and report.
  useEffect(() => {
    if (!importing || !env) return;
    setImporting(false);
    if (env.found) {
      if (env.site) setSite(env.site);
      if (env.email) setEmail(env.email);
      setEnvImport(env.hasToken);
      setEnvNote(env.missing?.length ? `missing: ${env.missing.join(", ")}` : "");
    } else setEnvNote(env.error ?? "No .env with ATLASSIAN_* variables found at the workspace root");
  }, [importing, env]);

  const connect = () => {
    store.connectAtlassian(envImport ? { site, email, tokenFrom: "env" } : { site, email, token });
    setToken("");
    setEnvImport(false);
  };
  return (
    <div class="form-stack">
      <TextField label="Site URL (ATLASSIAN_API_BASE_URL)" placeholder="https://your-site.atlassian.net" value={site} onInput={setSite} />
      <TextField label="Email (ATLASSIAN_API_EMAIL)" placeholder="you@company.com" value={email} onInput={setEmail} />
      <TokenField envImport={envImport} token={token} onInput={setToken} />
      <div class="row">
        <button type="button" disabled={busy || !site || !email || (envImport ? false : !token)} onClick={connect}>Connect</button>
        <button type="button" disabled={busy} onClick={() => { setImporting(true); setEnvNote(""); store.readAtlassianEnv(); }}>Import from .env</button>
        {envNote ? <span class="muted">{envNote}</span> : null}
      </div>
    </div>
  );
}

function TextField({ label, placeholder, value, onInput }: { label: string; placeholder: string; value: string; onInput(v: string): void }) {
  return (
    <label class="field"><span>{label}</span>
      <input value={value} placeholder={placeholder} onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
    </label>
  );
}

function TokenField({ envImport, token, onInput }: { envImport: boolean; token: string; onInput(v: string): void }) {
  return (
    <label class="field"><span>API token (ATLASSIAN_API_KEY)</span>
      {envImport ? (
        <span class="badge ok">token from .env</span>
      ) : (
        <input type="password" placeholder="paste API token" value={token} onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
      )}
    </label>
  );
}

export function IntegrationsSection({ store }: { store: Store }) {
  const sites = store.state.atlassianSites;
  const busy = !!store.state.atlassianBusy;
  const error = store.state.atlassianError;

  useEffect(() => {
    store.loadAtlassianStatus();
  }, []);

  return (
    <section class="card">
      <h3>Atlassian (Jira + Confluence Cloud)</h3>
      {sites.map((s) => (
        <SiteRow site={s} busy={busy} onDisconnect={() => store.disconnectAtlassian(s.ref)} />
      ))}
      <p class="hint">
        Create an API token at <a href="https://id.atlassian.com/manage/api-tokens">id.atlassian.com/manage/api-tokens</a>.
        Content read from Jira and Confluence is sent to your active agent's model channel.
      </p>
      <ConnectForm store={store} busy={busy} />
      {error ? <p class="error">{error}</p> : null}
    </section>
  );
}
