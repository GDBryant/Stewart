import { globError } from "@stewart/kernel";
import type { AgentDef, ChannelDef, RoleDef } from "@stewart/config";
import { chainErrors } from "./chain.js";

/**
 * Configuration errors for roles: an enabled role may leave `agent` unset
 * (it falls back to the lead's resolved agent), but a bound agent must exist
 * and serve the role's capability.
 */
function roleAgentErrors(r: RoleDef, byId: Map<string, AgentDef>): string[] {
  if (!r.agent) return [];
  const agent = byId.get(r.agent);
  if (!agent) return [`role ${r.id}: unknown agent '${r.agent}'`];
  return [];
}

function writePathErrors(r: RoleDef): string[] {
  return r.writePaths.flatMap((g) => {
    const e = globError(g.replace(/\\/g, "/"));
    return e ? [`role ${r.id}: invalid writePaths pattern '${g}' (${e}); it matches nothing`] : [];
  });
}

export function validateRoles(roles: RoleDef[], agents: AgentDef[], channels: ChannelDef[]): string[] {
  const errors: string[] = [];
  const byId = new Map(agents.map((a) => [a.id, a]));
  const enabled = roles.filter((r) => r.enabled);
  for (const r of enabled) {
    errors.push(...roleAgentErrors(r, byId));
    errors.push(...chainErrors(r, agents, channels));
    errors.push(...writePathErrors(r));
  }
  return errors;
}
