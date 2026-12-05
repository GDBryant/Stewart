// Public surface of @stewart/tasks. Only this file is importable from outside.
export { declaredCheck, runCheck, evidenceText, failureText } from "./checks.js";
export { CHECK_STATUS, FINDING_EVIDENCE, HEALTH_REPORT_FORMAT, healthReportInstruction, healthRepairInstruction, citeRepairInstruction } from "./healthContract.js";
export type { Check, WriteRecord, CheckInput, CheckResult, Evidence, EvidenceCode, ExternalCite, RunCheckArgs } from "./checks.js";
export { changeTracker } from "./changes.js";
export type { Baseline, ChangeTracker, CpPaths } from "./changesTypes.js";
export { renderPlan, renderPlanSummary, parsePlan, currentMilestone } from "./plan.js";
export type { Plan, Milestone, MilestoneCheck, MilestoneStatus } from "./plan.js";
