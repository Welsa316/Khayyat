import { ACTION_GROUPS, formatSalary } from "@ra/shared";
import type { ApplicationDto, EvaluationDto, HumanActionDto, JobListItemDto, WorkerStatusDto, WorkflowRunDto } from "@ra/shared/api-types";

export const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** SELECT list + joins producing a JobListItemDto row. */
export const JOB_LIST_SQL = `
  SELECT j.id, j.title, e.name AS employer, j.category_key, j.location_text, j.workplace_type, j.remote_scope,
         j.employment_type, j.salary_min, j.salary_max, j.salary_period, j.salary_currency, j.salary_text,
         j.posted_at, j.first_seen_at, j.last_seen_at, j.is_active, j.pipeline_status, j.prescreen_score,
         j.prescreen_reasons, p.source_url, s.adapter, ev.verdict, ev.tier, ev.fit_score, ev.qualification_score, ev.routing,
         j.experience_years_required, j.education_required, j.certifications_required, j.technologies, j.is_test,
         (SELECT a.status FROM applications a WHERE a.job_id = j.id ORDER BY a.created_at DESC LIMIT 1) AS application_status
    FROM jobs j
    JOIN employers e ON e.id = j.employer_id
    LEFT JOIN LATERAL (
      SELECT jp.source_url, jp.source_id FROM job_postings jp
       WHERE jp.job_id = j.id ORDER BY jp.is_active DESC, jp.last_seen_at DESC LIMIT 1
    ) p ON true
    LEFT JOIN discovery_sources s ON s.id = p.source_id
    LEFT JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toJobListItem(r: any): JobListItemDto {
  return {
    id: r.id,
    title: r.title,
    employer: r.employer,
    categoryKey: r.category_key,
    locationText: r.location_text,
    workplaceType: r.workplace_type,
    remoteScope: r.remote_scope,
    employmentType: r.employment_type,
    // Compact structured form for lists; the raw posting text is the fallback.
    salaryLabel: formatSalary({ min: r.salary_min, max: r.salary_max, period: r.salary_period, currency: r.salary_currency }) ?? r.salary_text,
    postedAt: iso(r.posted_at),
    firstSeenAt: iso(r.first_seen_at)!,
    lastSeenAt: iso(r.last_seen_at)!,
    isActive: r.is_active,
    pipelineStatus: r.pipeline_status,
    prescreenScore: r.prescreen_score,
    prescreenReasons: r.prescreen_reasons ?? [],
    sourceUrl: r.source_url ?? null,
    adapter: r.adapter ?? null,
    verdict: r.verdict ?? null,
    tier: r.tier ?? null,
    fitScore: r.fit_score ?? null,
    qualificationScore: r.qualification_score ?? null,
    routing: r.routing ?? null,
    applicationStatus: r.application_status ?? null,
    experienceYearsRequired: r.experience_years_required == null ? null : Number(r.experience_years_required),
    educationRequired: r.education_required ?? null,
    certificationsRequired: r.certifications_required ?? [],
    technologies: r.technologies ?? [],
    isTest: Boolean(r.is_test),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toEvaluation(ev: any, findings: { kind: string; requirement: string; evidence: string | null }[]): EvaluationDto {
  return {
    verdict: ev.verdict,
    modelVerdict: ev.model_verdict,
    tier: ev.tier,
    fitScore: ev.fit_score,
    interactionLoad: ev.interaction_load,
    healthBenefits: ev.health_benefits,
    stability: ev.stability,
    locationEligibility: ev.location_eligibility,
    compensationAssessment: ev.compensation_assessment,
    guardAdjustments: ev.guard_adjustments,
    summary: ev.summary,
    rubricVersion: ev.rubric_version,
    recommendedMasterResume: ev.recommended_master_resume,
    createdAt: iso(ev.created_at)!,
    findings,
    qualificationScore: ev.qualification_score ?? null,
    routing: ev.routing ?? null,
    scoreBreakdown: ev.score_breakdown ?? null,
    requirementAssessments: ev.requirement_assessments ?? [],
    employerLegitimacy: ev.employer_legitimacy ?? null,
    credibility: ev.credibility ?? null,
  };
}

const NEXT_STEP: Record<string, string> = {
  discovered: "Waiting for evaluation.",
  evaluating: "Being evaluated.",
  qualified: "Employer research starts next.",
  rejected: "Closed: not a fit.",
  researching: "The Employer Researcher is reading the employer's pages.",
  generating_documents: "The Resume Architect and Application Writer are tailoring the documents.",
  qa_pending: "Independent QA is checking every claim against the verified profile.",
  documents_ready: "Documents passed QA; queued for form preparation.",
  queued_for_application: "Queued for form preparation.",
  preparing_application: "Inspecting the form and mapping verified answers.",
  needs_human_action: "Waiting for you (see the action).",
  ready_for_submission: "Ready: review and submit it yourself, then record the confirmation.",
  submitting: "Submission started; record the confirmation.",
  submitted: "Submitted and verified. Watching for the employer's reply.",
  submission_unverified: "Submitted without evidence: add the confirmation to verify it.",
  failed: "A step failed after its retries; see the action to retry.",
  withdrawn: "Withdrawn.",
  employer_responded: "The employer replied.",
  interview_requested: "Interview requested.",
  rejected_by_employer: "Closed: the employer declined.",
  offer_received: "Offer received.",
};

/** SELECT list for ApplicationDto rows. */
export const APPLICATION_SQL = `
  SELECT a.*, j.title, e.name AS employer, ev.tier
    FROM applications a JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = j.employer_id
    LEFT JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toApplication(r: any): ApplicationDto {
  return {
    id: r.id,
    jobId: r.job_id,
    jobTitle: r.title,
    employer: r.employer,
    status: r.status,
    submittedAt: iso(r.submitted_at),
    submittedVia: r.submitted_via,
    notes: r.notes,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    tier: r.tier ?? null,
    routing: r.routing ?? null,
    qualificationScore: r.qualification_score ?? null,
    lane: r.lane ?? null,
    blockedReason: r.blocked_reason ?? null,
    lastCompletedStep: r.last_completed_step ?? null,
    lastError: r.last_error ?? null,
    statusChangedAt: iso(r.status_changed_at)!,
    documentRevisions: r.document_revisions ?? 0,
    applicationUrl: r.application_url ?? null,
    isTest: Boolean(r.is_test),
    nextStep: NEXT_STEP[r.status] ?? r.status,
  };
}

/** SELECT list for HumanActionDto rows. */
export const ACTION_SQL = `
  SELECT h.*, j.title AS job_title, e.name AS employer,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'version', d.version) ORDER BY d.kind)
                     FROM document_versions d WHERE d.id = ANY(h.document_ids)), '[]'::jsonb) AS documents
    FROM human_actions h LEFT JOIN jobs j ON j.id = h.job_id LEFT JOIN employers e ON e.id = j.employer_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toAction(r: any): HumanActionDto {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    detail: r.detail,
    priority: r.priority,
    status: r.status,
    jobId: r.job_id,
    taskId: r.task_id,
    createdAt: iso(r.created_at)!,
    resolvedAt: iso(r.resolved_at),
    resolutionNote: r.resolution_note,
    applicationId: r.application_id ?? null,
    applicationUrl: r.application_url ?? null,
    jobTitle: r.job_title ?? null,
    employer: r.employer ?? null,
    lastCompletedStep: r.last_completed_step ?? null,
    requiredAction: r.required_action ?? null,
    resumeInstructions: r.resume_instructions ?? null,
    resumeToStatus: r.resume_to_status ?? null,
    documents: r.documents ?? [],
    deadlineAt: iso(r.deadline_at),
    deferredUntil: iso(r.deferred_until),
    group: Object.entries(ACTION_GROUPS).find(([, kinds]) => (kinds as string[]).includes(r.kind))?.[0] ?? "Other",
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toWorker(r: any, offlineAfterSeconds: number): WorkerStatusDto {
  const last = r.last_heartbeat_at ? new Date(r.last_heartbeat_at) : null;
  return {
    id: r.id,
    name: r.name,
    online: Boolean(last && Date.now() - last.getTime() < offlineAfterSeconds * 1000),
    hostname: r.hostname,
    version: r.version,
    claudeCliVersion: r.claude_cli_version,
    claudeAuthMethod: r.claude_auth_method,
    activeTaskCount: r.active_task_count,
    maxConcurrency: r.max_concurrency,
    lastHeartbeatAt: iso(last),
    startedAt: iso(r.started_at),
    health: r.health ?? null,
    lastSleepDetectedAt: iso(r.last_sleep_detected_at ?? null),
  };
}

export const WORKFLOW_RUN_SQL = `
  SELECT w.*, COALESCE((SELECT jsonb_object_agg(status, n) FROM (
           SELECT status, count(*)::int AS n FROM tasks t WHERE t.workflow_run_id = w.id GROUP BY status) c), '{}'::jsonb) AS task_counts
    FROM workflow_runs w`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toWorkflowRun(r: any): WorkflowRunDto {
  return {
    id: r.id,
    trigger: r.trigger,
    status: r.status,
    stage: r.stage,
    scheduledFor: iso(r.scheduled_for),
    createdAt: iso(r.created_at)!,
    finishedAt: iso(r.finished_at),
    error: r.error,
    notes: Array.isArray(r.summary?.notes) ? r.summary.notes : [],
    taskCounts: r.task_counts ?? {},
  };
}
