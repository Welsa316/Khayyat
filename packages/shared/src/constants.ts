export const TASK_KINDS = [
  "discovery_fetch",
  "recruiter_triage",
  "eligibility_evaluation",
  "daily_report",
  "employer_scouting",
  "employer_research",
  "resume_generation",
  "cover_letter_generation",
  "document_qa",
  "application_preparation",
  "browser_preparation",
  "communication_classification",
  "browser_submission",
  "email_sync",
  "interview_prep",
  "follow_up_draft",
  "weekly_review",
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_STATUSES = ["queued", "leased", "succeeded", "failed", "cancelled", "deferred"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = ["succeeded", "failed", "cancelled"];

export const WORKFLOW_STAGES = ["discovery", "triage", "evaluation", "report", "done"] as const;
export const WORKFLOW_KINDS = ["daily_discovery", "daily_briefing", "employer_scouting", "weekly_review"] as const;
export type WorkflowKind = (typeof WORKFLOW_KINDS)[number];
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export const CATEGORY_KEYS = ["software_engineering", "it_support", "business_operations", "local_employment"] as const;
export type CategoryKey = (typeof CATEGORY_KEYS)[number];

export const PIPELINE_STATUSES = [
  "prescreen_rejected",
  "awaiting_triage",
  "triage_rejected",
  "awaiting_evaluation",
  "evaluated",
  "shortlisted",
  "dismissed",
] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

export const WORKPLACE_TYPES = ["remote", "hybrid", "onsite", "unknown"] as const;
export const REMOTE_SCOPES = ["us", "us_restricted", "global", "non_us", "not_remote", "unknown"] as const;
export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "temporary", "internship", "unknown"] as const;
export const SALARY_PERIODS = ["hour", "year", "month", "week"] as const;
export const INTERACTION_LOADS = ["low", "moderate", "high", "very_high", "unknown"] as const;
export const HEALTH_BENEFITS = ["confirmed", "likely_verify", "unverified", "no"] as const;
export const STABILITY_LEVELS = ["excellent", "good", "moderate", "low", "unknown"] as const;
export const LOCATION_ELIGIBILITY = [
  "local",
  "us_remote",
  "light_presence_out_of_state",
  "relocation_required",
  "ineligible",
  "unknown",
] as const;
export const COMPENSATION_ASSESSMENTS = [
  "meets_floor",
  "below_floor",
  "admitted_on_confirmed_medical",
  "unlisted",
  "unknown",
] as const;
export const REQUIREMENT_STATUSES = ["confirmed", "partial", "unverified", "not_met"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];
export const EMPLOYER_LEGITIMACY = ["verified", "likely", "unclear", "concerns"] as const;
export const ROUTINGS = ["priority", "secondary", "archive", "rejected"] as const;
export type Routing = (typeof ROUTINGS)[number];
export const VERDICTS = ["qualified", "stretch", "not_qualified", "needs_research", "excluded"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const TIERS = ["S", "A", "B", "C"] as const;
export type Tier = (typeof TIERS)[number];

/** Failure classes a worker reports; each maps to a distinct retry policy. */
export const FAILURE_KINDS = ["failed", "timed_out", "invalid_output", "usage_limited", "auth_error"] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/**
 * Why an attempt ended, which decides how it is retried and counted:
 * infrastructure (sleep, restart, lost lease), subscription (usage limit,
 * authentication), model (the model run failed or timed out), validation
 * (output failed the schema or the API's checks), task (the work itself
 * could not be done).
 */
export const FAILURE_CLASSES = ["infrastructure", "subscription", "model", "validation", "task"] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

/** The class implied by a failure report when the reporter did not name one. */
export function classifyFailure(kind: FailureKind, executor: "agent" | "deterministic", message: string): FailureClass {
  if (kind === "usage_limited" || kind === "auth_error") return "subscription";
  if (kind === "invalid_output") return "validation";
  if (kind === "timed_out") return "model";
  if (message.startsWith("Worker error:")) return "infrastructure";
  if (message.startsWith("Could not prepare task input:") || message.startsWith("Refused:")) return "task";
  return executor === "agent" ? "model" : "task";
}

/** Model families used to scope usage-limit pauses. */
export function modelFamily(model: string): string {
  const m = model.toLowerCase();
  for (const family of ["fable", "opus", "sonnet", "haiku"]) {
    if (m.includes(family)) return family;
  }
  return m;
}
