import { RUBRIC_VERSION } from "@ra/agents";
import type { Queryable } from "@ra/database";
import {
  eligibilityInputSchema,
  formatSalary,
  recruiterTriageInputSchema,
  dailyReportInputSchema,
  type DailyReportInput,
  type EligibilityInput,
  type RecruiterTriageInput,
  type TaskKind,
} from "@ra/shared";
import { z } from "zod";
import { compensationRulesFor, loadCandidateDossier, loadCandidateSnapshot, loadCategories } from "./context.js";
import { hydratePipelineInput } from "./hydrate-pipeline.js";
import { computeBriefingMetrics, computeRunMetrics } from "./metrics.js";

// Stored task inputs are small references (category + job ids). The full
// agent input is assembled at claim time from the database, so the agent always
// sees the current Candidate Truth File and current job data.

const jobRefInput = z.object({ categoryKey: z.string(), jobIds: z.array(z.string().uuid()).min(1) });

const TRIAGE_DESCRIPTION_MAX = 6_000;
const EVALUATION_DESCRIPTION_MAX = 12_000;

interface JobRow {
  id: string;
  title: string;
  employer: string;
  location_text: string | null;
  workplace_type: string;
  remote_scope: string;
  remote_restrictions: string | null;
  employment_type: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_period: string | null;
  salary_currency: string | null;
  salary_text: string | null;
  posted_at: Date | null;
  description_text: string | null;
  source_url: string;
}

async function loadJobs(db: Queryable, ids: string[]): Promise<JobRow[]> {
  const { rows } = await db.query<JobRow>(
    `SELECT j.id, j.title, e.name AS employer, j.location_text, j.workplace_type, j.remote_scope, j.remote_restrictions,
            j.employment_type, j.salary_min, j.salary_max, j.salary_period, j.salary_currency, j.salary_text, j.posted_at,
            j.description_text,
            (SELECT p.source_url FROM job_postings p WHERE p.job_id = j.id ORDER BY p.is_active DESC, p.last_seen_at DESC LIMIT 1) AS source_url
       FROM jobs j JOIN employers e ON e.id = j.employer_id
      WHERE j.id = ANY($1::uuid[])`,
    [ids],
  );
  return rows;
}

function salaryLabel(j: JobRow): string | null {
  return j.salary_text ?? formatSalary({ min: j.salary_min, max: j.salary_max, period: j.salary_period, currency: j.salary_currency });
}

function clip(text: string | null, max: number): string {
  const t = text ?? "";
  return t.length <= max ? t : `${t.slice(0, max)}\n…[truncated]`;
}

async function hydrateTriage(db: Queryable, raw: unknown): Promise<RecruiterTriageInput> {
  const ref = jobRefInput.parse(raw);
  const category = (await loadCategories(db)).find((c) => c.key === ref.categoryKey);
  if (!category) throw new Error(`Unknown category ${ref.categoryKey}`);
  const jobs = await loadJobs(db, ref.jobIds);
  if (jobs.length === 0) throw new Error("None of the referenced jobs exist anymore.");
  return recruiterTriageInputSchema.parse({
    categoryKey: category.key,
    categoryLabel: category.label,
    evaluationStandard: category.evaluation_standard,
    candidateSnapshot: await loadCandidateSnapshot(db),
    jobs: jobs.map((j) => ({
      jobId: j.id,
      title: j.title,
      employer: j.employer,
      locationText: j.location_text,
      workplaceType: j.workplace_type,
      remoteScope: j.remote_scope,
      employmentType: j.employment_type,
      salaryText: salaryLabel(j),
      postedAt: j.posted_at?.toISOString() ?? null,
      description: clip(j.description_text, TRIAGE_DESCRIPTION_MAX),
    })),
  });
}

async function hydrateEvaluation(db: Queryable, raw: unknown): Promise<EligibilityInput> {
  const ref = jobRefInput.parse(raw);
  const category = (await loadCategories(db)).find((c) => c.key === ref.categoryKey);
  if (!category) throw new Error(`Unknown category ${ref.categoryKey}`);
  const jobs = await loadJobs(db, ref.jobIds);
  if (jobs.length === 0) throw new Error("None of the referenced jobs exist anymore.");
  const requirements = await db.query<{ job_id: string; kind: string; text: string }>(
    `SELECT job_id, kind, text FROM job_requirements WHERE job_id = ANY($1::uuid[]) ORDER BY job_id, kind, ordinal`,
    [ref.jobIds],
  );
  const triage = await db.query<{ job_id: string; interaction_load: string | null; health_insurance_mentioned: boolean | null; class_year_gate: string | null }>(
    `SELECT DISTINCT ON (job_id) job_id, interaction_load, health_insurance_mentioned, class_year_gate
       FROM job_triage_decisions WHERE job_id = ANY($1::uuid[]) ORDER BY job_id, created_at DESC`,
    [ref.jobIds],
  );
  const reqs = (jobId: string, kind: string) => requirements.rows.filter((r) => r.job_id === jobId && r.kind === kind).map((r) => r.text);
  return eligibilityInputSchema.parse({
    rubricVersion: RUBRIC_VERSION,
    candidate: await loadCandidateDossier(db),
    category: {
      key: category.key,
      label: category.label,
      evaluationStandard: category.evaluation_standard,
      masterResumeLabel: category.master_resume_label,
      compensationRules: compensationRulesFor(category),
    },
    jobs: jobs.map((j) => {
      const t = triage.rows.find((r) => r.job_id === j.id);
      return {
        jobId: j.id,
        title: j.title,
        employer: j.employer,
        locationText: j.location_text,
        workplaceType: j.workplace_type,
        remoteScope: j.remote_scope,
        remoteRestrictions: j.remote_restrictions,
        employmentType: j.employment_type,
        salaryText: salaryLabel(j),
        sourceUrl: j.source_url,
        description: clip(j.description_text, EVALUATION_DESCRIPTION_MAX),
        requirements: {
          required: reqs(j.id, "required"),
          preferred: reqs(j.id, "preferred"),
          knockouts: reqs(j.id, "knockout"),
          responsibilities: reqs(j.id, "responsibility"),
          benefits: reqs(j.id, "benefit"),
        },
        triage: {
          interactionLoad: t?.interaction_load ?? "unknown",
          healthInsuranceMentioned: t?.health_insurance_mentioned ?? null,
          classYearGate: t?.class_year_gate ?? null,
        },
      };
    }),
  });
}

async function hydrateReport(db: Queryable, raw: unknown, timezone: string): Promise<DailyReportInput> {
  const { workflowRunId } = z.object({ workflowRunId: z.string().uuid() }).parse(raw);
  const kind = (await db.query<{ workflow_kind: string }>(`SELECT workflow_kind FROM workflow_runs WHERE id = $1`, [workflowRunId])).rows[0]?.workflow_kind;
  return dailyReportInputSchema.parse(
    kind === "daily_briefing" ? await computeBriefingMetrics(db, workflowRunId, timezone) : await computeRunMetrics(db, workflowRunId, timezone),
  );
}

export async function hydrateTaskInput(db: Queryable, kind: TaskKind, stored: unknown, timezone: string): Promise<unknown> {
  switch (kind) {
    case "discovery_fetch":
      return stored; // already self-contained
    case "recruiter_triage":
      return hydrateTriage(db, stored);
    case "eligibility_evaluation":
      return hydrateEvaluation(db, stored);
    case "daily_report":
      return hydrateReport(db, stored, timezone);
    default:
      return hydratePipelineInput(db, kind, stored, timezone);
  }
}
