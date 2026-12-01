import type { AgentSummary, RoleSummary, SkillSummary } from "./bridge.js";

/** What the role asks of its agent, as shown in the hint. */
function roleNeedText(role: RoleSummary): string {
  return `${role.kind ?? "agent"}${role.needs?.vision ? " with vision" : ""}`;
}

function RoleAgentField({ label, value, candidates, disabled, onPick }: {
  label: string;
  value: string | undefined;
  candidates: AgentSummary[];
  disabled?: boolean;
  onPick(next: string | undefined): void;
}) {
  const missing = value && !candidates.some((a) => a.id === value);
  return (
    <label class="field">
      <span>{label}</span>
      <select value={value ?? ""} disabled={disabled} onChange={(e) => onPick((e.target as HTMLSelectElement).value || undefined)}>
        <option value="">—</option>
        {missing ? <option value={value}>{value} (not qualified)</option> : null}
        {candidates.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}
      </select>
    </label>
  );
}

function CsvField({ label, values, onSave }: { label: string; values: string[] | undefined; onSave(next: string[]): void }) {
  return (
    <label class="field">
      <span>{label}</span>
      <input value={(values ?? []).join(", ")} onInput={(e) => onSave((e.target as HTMLInputElement).value.split(",").map((s) => s.trim()).filter(Boolean))} />
    </label>
  );
}

function ToolPicker({ tools, onSave }: { tools: string[] | undefined; onSave(next: string[]): void }) {
  return <CsvField label="tools (csv)" values={tools} onSave={onSave} />;
}

function TurnBudgetField({ value, onSave }: { value: RoleSummary["turnBudget"]; onSave(next: RoleSummary["turnBudget"]): void }) {
  return (
    <label class="field">
      <span>turnBudget</span>
      <input value={String(value ?? "")} onInput={(e) => {
        const v = (e.target as HTMLInputElement).value;
        onSave(v === "unlimited" ? "unlimited" : Number(v) || undefined);
      }} />
    </label>
  );
}

function SkillTicks({ skills, allSkills, needsWrite, onToggle }: {
  skills: string[] | undefined;
  allSkills: SkillSummary[];
  needsWrite: boolean;
  onToggle(id: string): void;
}) {
  return (
    <div class="field">
      <span>skills</span>
      <div class="skill-ticks">
        {allSkills.map((s) => (
          <label key={s.id} class="field-inline" title={s.description}>
            <input
              type="checkbox"
              checked={(skills ?? []).includes(s.id) || (s.id === "execution-contract" && needsWrite)}
              disabled={s.id === "execution-contract" && needsWrite}
              onChange={() => onToggle(s.id)}
            />
            {s.id}
            {s.updateAvailable ? <span class="warn">↑</span> : null}
          </label>
        ))}
      </div>
    </div>
  );
}

export function RoleEditForm({ role, candidates, allSkills, needsWrite, save, toggleSkill, isNew }: {
  role: RoleSummary;
  candidates: AgentSummary[];
  allSkills: SkillSummary[];
  needsWrite: boolean;
  save(patch: Partial<RoleSummary>): void;
  toggleSkill(id: string): void;
  isNew?: boolean;
}) {
  return (
    <div class="form">
      {isNew ? (
        <label class="field">
          <span>id</span>
          <input value={role.id} onInput={(e) => save({ id: (e.target as HTMLInputElement).value })} />
        </label>
      ) : null}
      <RoleAgentField label="primary agent" value={role.agent} candidates={candidates} onPick={(v) => save({ agent: v, secondary: !v || v === role.secondary ? undefined : role.secondary })} />
      <RoleAgentField label="secondary agent" value={role.secondary} candidates={candidates.filter((a) => a.id !== role.agent)} disabled={!role.agent} onPick={(v) => save({ secondary: v })} />
      {!candidates.length ? <p class="hint">No agent is qualified as {roleNeedText(role)}: run Qualify in Setup.</p> : null}
      <TurnBudgetField value={role.turnBudget} onSave={(v) => save({ turnBudget: v })} />
      <ToolPicker tools={role.tools} onSave={(v) => save({ tools: v })} />
      <CsvField label="writePaths (csv)" values={role.writePaths} onSave={(v) => save({ writePaths: v })} />
      <SkillTicks skills={role.skills} allSkills={allSkills} needsWrite={needsWrite} onToggle={toggleSkill} />
    </div>
  );
}
