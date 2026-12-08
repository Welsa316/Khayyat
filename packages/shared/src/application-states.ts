// The application lifecycle. The database enforces these transitions with a
// trigger over the application_transitions table, which migration 004 seeds
// from this same list (a test keeps the two identical).

export const APPLICATION_STATUSES = [
  "discovered",
  "evaluating",
  "qualified",
  "rejected",
  "researching",
  "generating_documents",
  "qa_pending",
  "documents_ready",
  "queued_for_application",
  "preparing_application",
  "needs_human_action",
  "ready_for_submission",
  "submitting",
  "submitted",
  "submission_unverified",
  "failed",
  "withdrawn",
  "employer_responded",
  "interview_requested",
  "rejected_by_employer",
  "offer_received",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** States in which the agency is still working toward a submission. */
export const ACTIVE_PREPARATION_STATUSES: readonly ApplicationStatus[] = [
  "qualified",
  "researching",
  "generating_documents",
  "qa_pending",
  "documents_ready",
  "queued_for_application",
  "preparing_application",
];

/** A status in this set means the employer has (or should have) the application. */
export const SUBMITTED_STATUSES: readonly ApplicationStatus[] = [
  "submitted",
  "submission_unverified",
  "employer_responded",
  "interview_requested",
  "rejected_by_employer",
  "offer_received",
];

/** Where a blocked application may resume once the human has acted. */
export const RESUMABLE_FROM_HUMAN_ACTION: readonly ApplicationStatus[] = [
  "researching",
  "generating_documents",
  "qa_pending",
  "documents_ready",
  "queued_for_application",
  "preparing_application",
  "ready_for_submission",
];

export const APPLICATION_TRANSITIONS: Readonly<Record<ApplicationStatus, readonly ApplicationStatus[]>> = {
  discovered: ["evaluating", "withdrawn"],
  evaluating: ["qualified", "rejected"],
  qualified: ["researching", "rejected", "withdrawn"],
  rejected: [],
  researching: ["generating_documents", "needs_human_action", "failed", "withdrawn"],
  generating_documents: ["qa_pending", "needs_human_action", "failed", "withdrawn"],
  // qa_pending → generating_documents is a bounded revision (max_document_revisions).
  qa_pending: ["documents_ready", "generating_documents", "needs_human_action", "failed", "withdrawn"],
  documents_ready: ["queued_for_application", "generating_documents", "withdrawn"],
  queued_for_application: ["preparing_application", "needs_human_action", "withdrawn"],
  preparing_application: ["ready_for_submission", "needs_human_action", "failed", "withdrawn"],
  needs_human_action: [...RESUMABLE_FROM_HUMAN_ACTION, "failed", "withdrawn"],
  ready_for_submission: ["submitting", "preparing_application", "needs_human_action", "withdrawn"],
  // Clicking Submit is not the same as a confirmed submission.
  submitting: ["submitted", "submission_unverified", "failed", "needs_human_action"],
  submitted: ["employer_responded", "interview_requested", "rejected_by_employer", "offer_received", "withdrawn"],
  // Back to ready only after Walid confirms nothing was received: never an automatic retry.
  submission_unverified: ["submitted", "ready_for_submission", "withdrawn"],
  failed: ["qualified", "researching", "generating_documents", "queued_for_application", "preparing_application", "withdrawn"],
  withdrawn: [],
  employer_responded: ["interview_requested", "rejected_by_employer", "offer_received", "withdrawn"],
  interview_requested: ["employer_responded", "offer_received", "rejected_by_employer", "withdrawn"],
  rejected_by_employer: [],
  offer_received: ["withdrawn"],
};

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return APPLICATION_TRANSITIONS[from].includes(to);
}

/** Kanban columns for the dashboard, in pipeline order. */
export const PIPELINE_COLUMNS: { key: string; label: string; statuses: ApplicationStatus[] }[] = [
  { key: "qualified", label: "Qualified", statuses: ["qualified"] },
  { key: "research", label: "Research", statuses: ["researching"] },
  { key: "documents", label: "Documents", statuses: ["generating_documents", "qa_pending"] },
  { key: "ready_docs", label: "Docs ready", statuses: ["documents_ready", "queued_for_application"] },
  { key: "preparing", label: "Preparing", statuses: ["preparing_application"] },
  { key: "blocked", label: "Needs you", statuses: ["needs_human_action", "failed"] },
  { key: "ready", label: "Ready to submit", statuses: ["ready_for_submission", "submitting", "submission_unverified"] },
  { key: "submitted", label: "Submitted", statuses: ["submitted", "employer_responded", "interview_requested"] },
  { key: "closed", label: "Closed", statuses: ["offer_received", "rejected_by_employer", "withdrawn", "rejected"] },
];

export const HUMAN_ACTION_KINDS = [
  "verify_information",
  "auth_required",
  "task_failed",
  "review_shortlist",
  "usage_limit",
  "configuration",
  "source_failing",
  "captcha",
  "mfa",
  "sign_in_required",
  "account_creation",
  "legal_attestation",
  "unknown_question",
  "sensitive_answer",
  "unsupported_form",
  "browser_permission",
  "final_submission_approval",
  "document_qa_failed",
  "communication_review",
  "interview_scheduling",
  "submission_verification",
  "follow_up_approval",
  "security_concern",
  "system_health",
  "agent_proposal",
] as const;

/** Command-center groups for the dashboard. */
export const ACTION_GROUPS: Record<string, HumanActionKind[]> = {
  "Submission approval": ["final_submission_approval", "submission_verification"],
  Authentication: ["sign_in_required", "mfa", "account_creation", "auth_required"],
  CAPTCHA: ["captcha"],
  "Missing information": ["unknown_question", "sensitive_answer", "verify_information", "legal_attestation", "document_qa_failed"],
  "Interview scheduling": ["interview_scheduling"],
  "Recruiter response": ["communication_review", "follow_up_approval"],
  "Failed automation": ["task_failed", "unsupported_form", "browser_permission", "source_failing", "usage_limit", "system_health", "configuration"],
  "Security concerns": ["security_concern"],
  "Agent proposals": ["agent_proposal"],
};
export type HumanActionKind = (typeof HUMAN_ACTION_KINDS)[number];
