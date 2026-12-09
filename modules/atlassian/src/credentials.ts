// AtlassianCredentials: memory-first token store, site list sync, connect/disconnect/status, 401 flip, secretValues hook.
import { errorMessage, type Clock, type Fetcher } from "@stewart/kernel";
import { AtlassianClient } from "./client.js";
import { myself } from "./jira.js";
import { AtlassianError, parseSiteRef, type AtlassianSiteConfig, type AtlassianSiteStatus } from "./types.js";

export interface SecretRegistry {
  set(key: string, value: string): void;
  delete(key: string): void;
}

type Secrets = { get(ref: string): Promise<string | undefined>; set(ref: string, value: string): Promise<void>; delete(ref: string): Promise<void> };

export interface CredentialsDeps {
  fetch: Fetcher;
  secretValues: SecretRegistry;
  clock?: Clock;
  /** Persist updated sites list to user settings.yaml and reload config. */
  saveSites: (sites: AtlassianSiteConfig[]) => Promise<void>;
}

interface SiteEntry {
  ref: string;
  email: string;
  state: "connected" | "not_authenticated";
  displayName?: string;
  lastChecked?: number;
}

export class AtlassianCredentials {
  private readonly sites = new Map<string, SiteEntry>();
  private readonly basics = new Map<string, string>();
  private readonly skipped = new Set<string>();

  constructor(private readonly deps: CredentialsDeps) {}

  /** Called on attachProject and reload. Loads tokens memory-first; drops sites removed from config. */
  async syncFromConfig(sites: AtlassianSiteConfig[], secrets: Secrets): Promise<void> {
    const keep = new Set(sites.map((s) => s.site));
    for (const ref of [...this.sites.keys()]) {
      if (!keep.has(ref)) {
        this.sites.delete(ref);
        this.basics.delete(ref);
        this.deps.secretValues.delete(`atlassian:${ref}:token`);
        this.deps.secretValues.delete(`atlassian:${ref}:basic`);
      }
    }
    for (const s of sites) {
      const ref = parseSiteRef(s.site);
      if (this.sites.has(ref) && this.sites.get(ref)!.state === "connected") continue;
      const token = await secrets.get(`atlassian:${ref}:token`);
      if (token !== undefined) {
        this.basics.set(ref, Buffer.from(`${s.email}:${token}`).toString("base64"));
        this.deps.secretValues.set(`atlassian:${ref}:token`, token);
        this.deps.secretValues.set(`atlassian:${ref}:basic`, this.basics.get(ref)!);
      }
      this.sites.set(ref, {
        ref, email: s.email,
        state: token !== undefined ? "connected" : "not_authenticated",
        displayName: this.sites.get(ref)?.displayName,
      });
    }
  }

  /** Verify via /myself before anything is persisted; register secrets for redaction up front (D7). */
  async connect(input: { site: string; email: string; token: string }, secrets: Secrets, signal?: AbortSignal): Promise<{ ref: string; email: string; displayName: string; accountId: string }> {
    const ref = parseSiteRef(input.site);
    const email = input.email.trim();
    const token = input.token.trim();
    if (!email) throw new AtlassianError("InvalidSite", "email must not be empty");
    if (!token) throw new AtlassianError("InvalidSite", "token must not be empty");
    const basic = Buffer.from(`${email}:${token}`).toString("base64");
    const tokenKey = `atlassian:${ref}:token`;
    const basicKey = `atlassian:${ref}:basic`;
    this.deps.secretValues.set(tokenKey, token);
    this.deps.secretValues.set(basicKey, basic);
    this.basics.set(ref, basic);
    const wasConnected = this.sites.get(ref)?.state === "connected";
    const client = new AtlassianClient({ fetch: this.deps.fetch, siteRef: ref, auth: () => `Basic ${basic}`, clock: this.deps.clock });
    try {
      const me = await myself(client, signal);
      this.sites.set(ref, { ref, email, state: "connected", displayName: me.displayName, lastChecked: (this.deps.clock?.now ?? Date.now)() });
      this.skipped.clear();
      try {
        await secrets.set(tokenKey, token);
      } catch (e) {
        throw new AtlassianError("Upstream", `token verified but could not be saved to the IDE secret store: ${errorMessage(e)}`);
      }
      await this.upsertSite({ site: ref, email });
      return { ref, email, displayName: me.displayName, accountId: me.accountId };
    } catch (e) {
      if (!wasConnected) {
        this.deps.secretValues.delete(tokenKey);
        this.deps.secretValues.delete(basicKey);
        this.basics.delete(ref);
      }
      throw e;
    }
  }

  /** Remove the site everywhere: memory, secretValues, IDE secret store, settings.yaml. */
  async disconnect(siteRef: string, secrets: Secrets): Promise<void> {
    const ref = parseSiteRef(siteRef);
    this.sites.delete(ref);
    this.basics.delete(ref);
    this.deps.secretValues.delete(`atlassian:${ref}:token`);
    this.deps.secretValues.delete(`atlassian:${ref}:basic`);
    await secrets.delete(`atlassian:${ref}:token`);
    await this.saveSitesWithout(ref);
  }

  /** Pure in-memory snapshot; no network call. */
  status(): AtlassianSiteStatus[] {
    return [...this.sites.values()].map((s) => ({
      ref: s.ref, email: s.email, state: s.state, ...(s.displayName !== undefined ? { displayName: s.displayName } : {}), ...(s.lastChecked !== undefined ? { lastChecked: s.lastChecked } : {}),
    }));
  }

  /** Flip a site to not_authenticated (called by client.onUnauthorized). */
  markUnauthenticated(siteRef: string): void {
    const s = this.sites.get(siteRef);
    if (s) s.state = "not_authenticated";
  }

  isSkipped(sessionId: string): boolean { return this.skipped.has(sessionId); }
  markSkipped(sessionId: string): void { this.skipped.add(sessionId); }
  clearSkipped(sessionId: string): void { this.skipped.delete(sessionId); }

  /** Resolve the client for a site: explicit ref, or the single connected site; refuses otherwise. */
  clientFor(siteRef?: string): { client: AtlassianClient; ref: string } {
    let ref: string;
    if (siteRef !== undefined && siteRef !== "") {
      ref = parseSiteRef(siteRef);
      if (this.sites.get(ref)?.state !== "connected") throw new AtlassianError("NotAuthed", `site ${ref} is not connected; call atlassian_connect`);
    } else {
      const connected = [...this.sites.values()].filter((s) => s.state === "connected");
      if (connected.length === 0) throw new AtlassianError("NotAuthed", "No Atlassian site connected; call atlassian_connect");
      if (connected.length > 1) throw new Error(`Multiple Atlassian sites connected; pass site: ${connected.map((s) => s.ref).join(", ")}`);
      ref = connected[0]!.ref;
    }
    const auth = () => {
      const basic = this.basics.get(ref);
      return basic !== undefined ? `Basic ${basic}` : undefined;
    };
    return { client: new AtlassianClient({ fetch: this.deps.fetch, siteRef: ref, auth, clock: this.deps.clock, onUnauthorized: () => this.markUnauthenticated(ref) }), ref };
  }

  private async upsertSite(site: AtlassianSiteConfig): Promise<void> {
    await this.mutateConfig((list) => {
      const rest = list.filter((s) => s.site !== site.site);
      return [...rest, site];
    });
  }

  private async saveSitesWithout(ref: string): Promise<void> {
    await this.mutateConfig((list) => list.filter((s) => s.site !== ref));
  }

  private async mutateConfig(fn: (list: AtlassianSiteConfig[]) => AtlassianSiteConfig[]): Promise<void> {
    const current = this.status().map((s) => ({ site: s.ref, email: s.email }));
    await this.deps.saveSites(fn(current));
  }
}
