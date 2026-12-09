import type { Clock, HostPort, IdGen } from "@stewart/kernel";
import type { RunEvent } from "@stewart/protocol";
import type { ManagedChannel } from "@stewart/channels";
import type { Interaction } from "@stewart/interaction";
import type { Permissions } from "@stewart/permissions";
import type { EffectiveConfig } from "@stewart/roles-skills";
import type { Engine } from "@stewart/engines";
import type { Tool } from "@stewart/tools";

export interface AtlassianCtx {
  sessionId: string;
  runId: string;
  roleId: string;
}

export interface SessionDeps {
  host: HostPort;
  bus: { emit(ev: RunEvent): void };
  ids: IdGen;
  clock: Clock;
  interaction: Interaction;
  permissions: Permissions;
  channelFor: (id: string) => ManagedChannel;
  config: () => EffectiveConfig;
  engineFor?: (channelType: string) => Engine;
  /** Lead-only Atlassian tools (M3); absent → no Atlassian tools (child runs are read-only and never get them). */
  atlassian?: (ctx: AtlassianCtx) => Tool[];
  onSessionDeleted?: (sessionId: string) => void;
}

export interface SendRequest {
  sessionId?: string;
  text: string;
  images?: string[];
}
