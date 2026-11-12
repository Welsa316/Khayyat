import { RUBRIC_VERSION } from "@ra/agents";
import { getSettings, ingestDiscoveryOutput, openHumanAction, type CompletionContext } from "@ra/database";
import { applyEvaluationGuards, isShortlisted, scoreQualification } from "@ra/job-scoring";
import {
  dailyReportOutputSchema,
  discoveryOutputSchema,
  eligibilityOutputSchema,
  recruiterTriageOutputSchema,
  type TaskKind,
} from "@ra/shared";
import { z } from "zod";
import { applyPipelineResult, PIPELINE_OUTPUT_SCHEMAS } from "./apply-pipeline.js";
import { notify } from "./autonomy.js";
import { loadCategories, primaryCandidateId } from "./context.js";

// Writes each task kind's validated output into the domain tables, inside the
// transaction that completes the task. Throwing here rolls everything back.

const jobRefInput = z.object({ categoryKey: z.string(), jobIds: z.array(z.string().uuid()), escalation: z.boolean().optional() });

export class OutputRejectedError extends Error {}

/** Parse the worker's output for this kind; a mismatch is an invalid_output failure. */
const OUTPUT_SCHEMAS: Partial<Record<TaskKind, z.ZodType>> = {
  discovery_fetch: discoveryOutputSchema,
  recruiter_triage: recruiterTriageOutputSchema,
  eligibility_evaluation: eligibilityOutputSchema,
  daily_report: dailyReportOutputSchema,
  ...PIPELINE_OUTPUT_SCHEMAS,
};

export function validateTaskOutput(kind: TaskKind, output: unknown): unknown {
  const schema = OUTPUT_SCHEMAS[kind];
  if (!schema) throw new OutputRejectedError(`No output contract for ${kind}`);
  const parsed = schema.safeParse(output);
  if (!parsed.success) {
    throw new OutputRejectedError(
      `Output for ${kind} failed validation: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  return parsed.data;
}

async function applyDiscovery(ctx: CompletionContext, output: z.infer<typeof discoveryOutputSchema>) {
  const result = await ingestDiscoveryOutput(ctx.client, output, new Date());
  return {
    postingsFetched: output.sources.reduce((a, s) => a + s.postingCount, 0),
    postingsInCategory: output.postings.length,
    sourcesOk: output.sources.filter((s) => s.status === "ok").length,
    sourcesFailed: output.sources.filter((s) => s.status !== "ok").length,
    newJobs: result.newJobs,
    newEligible: result.newEligibleJobIds.length,
    prescreenRejected: result.prescreenRejected,
    updatedJobs: result.updatedJobs,
    closedPostings: result.closedPostings,
  };
}

async function applyTriage(ctx: CompletionContext, output: z.infer<typeof recruiterTriageOutputSchema>) {
  const ref = jobRefInput.parse(ctx.task.input);
  const allowed = new Set(ref.jobIds);
  const handled = new Set<string>();
  let advanced = 0;
  const model = (
    await ctx.client.query<{ models_used: string[] }>(`SELECT models_used FROM task_executions WHERE id = $1`, [ctx.executionId])
  ).rows[0]?.models_used.join(", ") || null;
  for (const d of output.jobs) {
    // Ignore ids the agent was not given (hallucinated or mistyped) and duplicates.
    if (!allowed.has(d.jobId) || handled.has(d.jobId)) continue;
    handled.add(d.jobId);
    // Agent-extracted pay is used only when consistent (min <= max, a period).
    const hasPay = (d.salaryMin != null || d.salaryMax != null) && d.salaryPeriod != null;
    const consistentPay = hasPay && (d.salaryMin == null || d.salaryMax == null || d.salaryMin <= d.salaryMax);
    await ctx.client.query(
      `INSERT INTO job_triage_decisions (job_id, task_id, agent_key, decision, reason, interaction_load, health_insurance_mentioned,
                                         class_year_gate, confidence, escalated, model_used)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (task_id, job_id) DO NOTHING`,
      [d.jobId, ctx.task.id, ctx.task.agent_key, d.decision, d.reason, d.interactionLoad, d.healthInsuranceMentioned, d.classYearGate,
       d.confidence, Boolean(ref.escalation), model],
    );
    // Fill structured fields the deterministic parser could not, never overwriting facts it already had.
    await ctx.client.query(
      `UPDATE jobs SET
         pipeline_status = $2,
         workplace_type = CASE WHEN workplace_type = 'unknown' THEN $3 ELSE workplace_type END,
         remote_scope = CASE WHEN remote_scope = 'unknown' THEN $4 ELSE remote_scope END,
         remote_restrictions = COALESCE(remote_restrictions, $5),
         employment_type = CASE WHEN employment_type = 'unknown' THEN $6 ELSE employment_type END,
         -- Fill pay only when the job has none: never mix the parser's figures
         -- with the agent's (that can invert the range or mix units).
         salary_min = CASE WHEN salary_min IS NULL AND salary_max IS NULL THEN $7 ELSE salary_min END,
         salary_max = CASE WHEN salary_min IS NULL AND salary_max IS NULL THEN $8 ELSE salary_max END,
         salary_period = CASE WHEN salary_min IS NULL AND salary_max IS NULL THEN $9 ELSE salary_period END,
         experience_years_required = $10,
         education_required = $11,
         certifications_required = $12,
         technologies = $13
       WHERE id = $1 AND pipeline_status = ANY($14::text[])`,
      [
        d.jobId,
        d.decision === "advance" ? "awaiting_evaluation" : "triage_rejected",
        d.workplaceType,
        d.remoteScope,
        d.remoteRestrictions,
        d.employmentType,
        consistentPay ? d.salaryMin : null,
        consistentPay ? d.salaryMax : null,
        consistentPay ? d.salaryPeriod : null,
        d.yearsExperienceRequired,
        d.educationRequired?.slice(0, 500) ?? null,
        d.certificationsRequired.map((c) => c.slice(0, 200)),
        d.technologies.map((t) => t.slice(0, 100)).slice(0, 60),
        // An escalated (Opus) decision supersedes the first pass.
        ref.escalation ? ["awaiting_evaluation", "triage_rejected"] : ["awaiting_triage"],
      ],
    );
    await ctx.client.query(`DELETE FROM job_requirements WHERE job_id = $1`, [d.jobId]);
    const groups: [string, string[]][] = [
      ["required", d.requiredQualifications],
      ["preferred", d.preferredQualifications],
      ["responsibility", d.responsibilities],
      ["knockout", d.knockouts],
      ["benefit", d.benefitsMentioned],
    ];
    for (const [kind, items] of groups) {
      for (const [ordinal, text] of items.entries()) {
        await ctx.client.query(
          `INSERT INTO job_requirements (job_id, kind, text, ordinal, task_execution_id) VALUES ($1, $2, $3, $4, $5)`,
          [d.jobId, kind, text.slice(0, 1000), ordinal, ctx.executionId],
        );
      }
    }
    if (d.decision === "advance") advanced += 1;
  }
  const missing = ref.jobIds.filter((id) => !handled.has(id));
  return { triaged: handled.size, advanced, rejected: handled.size - advanced, missingFromOutput: missing.length };
}

async function applyEvaluation(ctx: CompletionContext, output: z.infer<typeof eligibilityOutputSchema>) {
  const ref = jobRefInput.parse(ctx.task.input);
  const candidateId = await primaryCandidateId(ctx.client);
  if (!candidateId) throw new Error("No candidate profile imported.");
  const category = (await loadCategories(ctx.client)).find((c) => c.key === ref.categoryKey);
  if (!category) throw new Error(`Unknown category ${ref.categoryKey}`);
  const allowed = new Set(ref.jobIds);
  const handled = new Set<string>();
  const settings = await getSettings(ctx.client);
  let shortlisted = 0;
  let guardAdjusted = 0;

  for (const e of output.evaluations) {
    if (!allowed.has(e.jobId) || handled.has(e.jobId)) continue;
    handled.add(e.jobId);
    const job = (
      await ctx.client.query<{ employment_type: string; salary_min: number | null; salary_max: number | null; salary_period: "hour" | "year" | "month" | "week" | null; title: string; posted_at: Date | null }>(
        `SELECT employment_type, salary_min, salary_max, salary_period, title, posted_at FROM jobs WHERE id = $1`,
        [e.jobId],
      )
    ).rows[0];
    if (!job) continue;
    const guarded = applyEvaluationGuards(
      e,
      { employmentType: job.employment_type, salaryMin: job.salary_min, salaryMax: job.salary_max, salaryPeriod: job.salary_period },
      {
        minHourlyRate: category.min_hourly_rate,
        minHourlyRateWithMedical: category.min_hourly_rate_with_medical,
        lightPresenceRelocationFloor: category.light_presence_relocation_floor,
        fullRelocationFloor: category.full_relocation_floor,
      },
    );
    if (guarded.adjustments.length) guardAdjusted += 1;
    const score = scoreQualification(
      e,
      guarded.verdict,
      { salaryMin: job.salary_min, salaryMax: job.salary_max, salaryPeriod: job.salary_period, postedAt: job.posted_at },
      {
        weights: {
          hardQualifications: settings.score_weight_hard_qualifications,
          skillAlignment: settings.score_weight_skill_alignment,
          location: settings.score_weight_location,
          compensation: settings.score_weight_compensation,
          opportunityQuality: settings.score_weight_opportunity_quality,
        },
        thresholds: { priority: settings.score_priority_threshold, secondary: settings.score_secondary_threshold },
        compensation: {
          preferredAnnualTarget: category.preferred_annual_target,
          flexibleAnnualMinimum: category.flexible_annual_minimum,
          flexibleRequiresBenefits: category.flexible_minimum_requires_benefits,
        },
      },
    );

    await ctx.client.query(`UPDATE job_evaluations SET is_current = false WHERE job_id = $1 AND candidate_id = $2 AND is_current`, [e.jobId, candidateId]);
    const { rows } = await ctx.client.query<{ id: string }>(
      `INSERT INTO job_evaluations (job_id, candidate_id, task_id, rubric_version, category_key, verdict, model_verdict, tier, fit_score,
                                    interaction_load, health_benefits, stability, location_eligibility, compensation_assessment,
                                    guard_adjustments, recommended_master_resume, summary, qualification_score, score_breakdown,
                                    routing, requirement_assessments, employer_legitimacy, credibility)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
       ON CONFLICT (task_id, job_id) DO UPDATE SET is_current = true
       RETURNING id`,
      [
        e.jobId, candidateId, ctx.task.id, RUBRIC_VERSION, category.key, guarded.verdict, e.verdict, guarded.tier, e.fitScore,
        e.interactionLoad, e.healthBenefits, e.stability, e.locationEligibility, e.compensationAssessment,
        guarded.adjustments, category.master_resume_label, e.summary, score.score,
        JSON.stringify({ components: score.components, flags: score.flags }), score.routing,
        JSON.stringify(e.requirementAssessments), e.employerLegitimacy, e.credibility.slice(0, 1000),
      ],
    );
    const evaluationId = rows[0]!.id;
    await ctx.client.query(`DELETE FROM evaluation_findings WHERE evaluation_id = $1`, [evaluationId]);
    const findings: [string, string, string | null][] = [
      ...e.hardDisqualifiers.map((f) => ["hard_disqualifier", f.requirement, f.evidence] as [string, string, string]),
      ...e.confirmedQualifications.map((f) => ["confirmed_qualification", f.requirement, f.evidence] as [string, string, string]),
      ...e.transferableQualifications.map((f) => ["transferable_qualification", f.requirement, f.evidence] as [string, string, string]),
      ...e.preferredQualifications.map((f) => [f.met ? "preferred_met" : "preferred_missing", f.requirement, f.evidence] as [string, string, string]),
      ...e.gaps.map((f) => ["gap", f.requirement, f.evidence] as [string, string, string]),
      ...e.missingInformation.map((f) => ["missing_information", f.item, f.howToResolve] as [string, string, string]),
      ...e.requirementAssessments
        .filter((r) => r.kind === "mandatory" && (r.status === "partial" || r.status === "unverified"))
        .map((r) => [r.status === "partial" ? "partial_match" : "unverified_requirement", r.requirement, r.evidence] as [string, string, string]),
    ];
    const ordinals = new Map<string, number>();
    for (const [kind, requirement, evidence] of findings) {
      const ordinal = ordinals.get(kind) ?? 0;
      ordinals.set(kind, ordinal + 1);
      await ctx.client.query(
        `INSERT INTO evaluation_findings (evaluation_id, kind, requirement, evidence, ordinal) VALUES ($1, $2, $3, $4, $5)`,
        [evaluationId, kind, requirement.slice(0, 1000), evidence?.slice(0, 2000) ?? null, ordinal],
      );
    }

    // Shortlisted means worth an application: qualified or a stretch, and a
    // priority or secondary score. A hard disqualifier is routed "rejected".
    const onShortlist = isShortlisted(guarded) && (score.routing === "priority" || score.routing === "secondary");
    if (onShortlist) shortlisted += 1;
    await ctx.client.query(
      `UPDATE jobs SET pipeline_status = $2 WHERE id = $1 AND pipeline_status IN ('awaiting_evaluation', 'evaluated', 'shortlisted')`,
      [e.jobId, onShortlist ? "shortlisted" : "evaluated"],
    );
    // One verification prompt per top-tier role, not per missing fact: an
    // action queue that fires on every job would just be ignored.
    if (onShortlist && score.routing === "priority" && e.missingInformation.length > 0) {
      await openHumanAction(ctx.client, {
        kind: "verify_information",
        title: `Verify before applying: ${job.title}`,
        detail: e.missingInformation.map((m) => `• ${m.item} — ${m.howToResolve}`).join("\n"),
        priority: score.score >= 90 ? "high" : "normal",
        dedupeKey: `verify:${e.jobId}`,
        jobId: e.jobId,
        taskId: ctx.task.id,
      });
    }
  }
  return { evaluated: handled.size, shortlisted, guardAdjusted, missingFromOutput: ref.jobIds.filter((id) => !handled.has(id)).length };
}

const reportTaskInput = z.object({
  workflowRunId: z.string().uuid(),
  // Snapshot of exactly what the model was shown, saved at claim time.
  reportSnapshot: z.object({ reportDate: z.string(), metrics: z.record(z.string(), z.number()) }),
});

async function applyReport(ctx: CompletionContext, output: z.infer<typeof dailyReportOutputSchema>) {
  const { workflowRunId: runId, reportSnapshot: metricsInput } = reportTaskInput.parse(ctx.task.input);
  const model = (
    await ctx.client.query<{ models_used: string[] }>(`SELECT models_used FROM task_executions WHERE id = $1`, [ctx.executionId])
  ).rows[0]?.models_used.join(", ");
  const content = [
    output.summaryMarkdown.trim(),
    output.priorities.length ? `\n### Priorities\n${output.priorities.map((p) => `1. ${p}`).join("\n")}` : "",
    output.risks.length ? `\n### Risks\n${output.risks.map((r) => `- ${r}`).join("\n")}` : "",
  ].join("\n");
  await ctx.client.query(
    `INSERT INTO daily_reports (report_date, workflow_run_id, task_id, headline, content_md, metrics, model_used)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (workflow_run_id) DO UPDATE SET headline = EXCLUDED.headline, content_md = EXCLUDED.content_md,
       metrics = EXCLUDED.metrics, model_used = EXCLUDED.model_used, task_id = EXCLUDED.task_id`,
    [metricsInput.reportDate, runId, ctx.task.id, output.headline, content, JSON.stringify(metricsInput.metrics), model ?? null],
  );
  for (const [key, value] of Object.entries(metricsInput.metrics)) {
    await ctx.client.query(
      `INSERT INTO metric_snapshots (snapshot_date, metric_key, value) VALUES ($1, $2, $3)
       ON CONFLICT (snapshot_date, metric_key) DO UPDATE SET value = EXCLUDED.value`,
      [metricsInput.reportDate, key, value],
    );
  }
  await notify(ctx.client, { kind: "briefing", priority: "normal", title: "Morning briefing", body: output.headline, link: "/", dedupeKey: `briefing:${runId}` });
  return { headline: output.headline };
}

export async function applyTaskResult(ctx: CompletionContext, output: unknown): Promise<unknown> {
  switch (ctx.task.kind) {
    case "discovery_fetch":
      return applyDiscovery(ctx, output as z.infer<typeof discoveryOutputSchema>);
    case "recruiter_triage":
      return applyTriage(ctx, output as z.infer<typeof recruiterTriageOutputSchema>);
    case "eligibility_evaluation":
      return applyEvaluation(ctx, output as z.infer<typeof eligibilityOutputSchema>);
    case "daily_report":
      return applyReport(ctx, output as z.infer<typeof dailyReportOutputSchema>);
    default:
      return applyPipelineResult(ctx, output);
  }
}
