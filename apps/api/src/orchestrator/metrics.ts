import type { Queryable } from "@ra/database";
import { formatSalary, type DailyReportInput } from "@ra/shared";

// Every number the Chief of Staff reports is computed here, from the database.

export async function computeRunMetrics(db: Queryable, runId: string, timezone: string): Promise<DailyReportInput> {
  const run = (
    await db.query<{ created_at: Date; report_date: string }>(
      `SELECT created_at, to_char(created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS report_date FROM workflow_runs WHERE id = $1`,
      [runId, timezone],
    )
  ).rows[0];
  if (!run) throw new Error(`workflow run ${runId} not found`);

  const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params)).rows[0]?.n ?? 0;
  const inRunTask = `SELECT id FROM tasks WHERE workflow_run_id = $1`;

  const discovery = await db.query<{ output: { newJobs?: number; prescreenRejected?: number; postingsFetched?: number; sourcesOk?: number; sourcesFailed?: number } | null }>(
    `SELECT output FROM tasks WHERE workflow_run_id = $1 AND kind = 'discovery_fetch' AND status = 'succeeded'`,
    [runId],
  );
  const sum = (key: "newJobs" | "prescreenRejected" | "postingsFetched" | "sourcesOk" | "sourcesFailed") =>
    discovery.rows.reduce((acc, r) => acc + (r.output?.[key] ?? 0), 0);

  const metrics: Record<string, number> = {
    postings_fetched: sum("postingsFetched"),
    sources_ok: sum("sourcesOk"),
    sources_failed: sum("sourcesFailed"),
    // "In scope" means passed the pre-screen, as on the Metrics page; every new
    // job matched a category, and the filtered-out ones are inside new_jobs_found.
    new_jobs_found: sum("newJobs"),
    new_jobs_filtered_out: sum("prescreenRejected"),
    new_jobs_in_scope: sum("newJobs") - sum("prescreenRejected"),
    triaged: await count(`SELECT count(*)::int AS n FROM job_triage_decisions WHERE task_id IN (${inRunTask})`, [runId]),
    triage_advanced: await count(`SELECT count(*)::int AS n FROM job_triage_decisions WHERE decision = 'advance' AND task_id IN (${inRunTask})`, [runId]),
    evaluated: await count(`SELECT count(*)::int AS n FROM job_evaluations WHERE task_id IN (${inRunTask})`, [runId]),
    newly_shortlisted: await count(
      `SELECT count(*)::int AS n FROM job_evaluations e JOIN jobs j ON j.id = e.job_id
        WHERE e.task_id IN (${inRunTask}) AND e.is_current AND j.pipeline_status = 'shortlisted'`,
      [runId],
    ),
    shortlist_total_active: await count(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'shortlisted' AND is_active`),
    backlog_awaiting_triage: await count(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'awaiting_triage' AND is_active`),
    backlog_awaiting_evaluation: await count(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'awaiting_evaluation' AND is_active`),
    applications_ready_for_review: await count(`SELECT count(*)::int AS n FROM applications WHERE status = 'ready_for_submission' AND NOT is_test`),
    applications_submitted_total: await count(`SELECT count(*)::int AS n FROM applications WHERE submitted_at IS NOT NULL AND NOT is_test`),
    open_human_actions: await count(`SELECT count(*)::int AS n FROM human_actions h WHERE h.status = 'open' AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = h.application_id AND ta.is_test)`),
    failed_tasks: await count(`SELECT count(*)::int AS n FROM tasks WHERE workflow_run_id = $1 AND status = 'failed'`, [runId]),
    agent_runs: await count(
      `SELECT count(*)::int AS n FROM task_executions WHERE executor = 'agent' AND task_id IN (${inRunTask}) AND status <> 'running'`,
      [runId],
    ),
  };

  const shortlist = await db.query<{
    title: string; employer: string; tier: string | null; verdict: string; fit_score: number; location_text: string | null;
    salary_min: number | null; salary_max: number | null; salary_period: string | null; salary_text: string | null;
    health_benefits: string; interaction_load: string; summary: string; source_url: string;
  }>(
    `SELECT j.title, e.name AS employer, ev.tier, ev.verdict, ev.fit_score, j.location_text, j.salary_min, j.salary_max,
            j.salary_period, j.salary_text, ev.health_benefits, ev.interaction_load, ev.summary,
            (SELECT p.source_url FROM job_postings p WHERE p.job_id = j.id ORDER BY p.last_seen_at DESC LIMIT 1) AS source_url
       FROM jobs j JOIN employers e ON e.id = j.employer_id
       JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current
      WHERE j.pipeline_status = 'shortlisted' AND j.is_active
      ORDER BY ev.tier, ev.fit_score DESC
      LIMIT 8`,
  );
  const failures = await db.query<{ kind: string; last_error: string | null }>(
    `SELECT kind, last_error FROM tasks WHERE workflow_run_id = $1 AND status = 'failed'`,
    [runId],
  );
  const actions = await db.query<{ title: string; priority: string }>(
    `SELECT title, priority FROM human_actions h WHERE h.status = 'open' AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = h.application_id AND ta.is_test)
      ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at LIMIT 10`,
  );
  const sources = await db.query<{ display_name: string; last_status: string | null; last_error: string | null; consecutive_failures: number }>(
    `SELECT display_name, last_status, last_error, consecutive_failures FROM discovery_sources
      WHERE enabled AND (last_status IS DISTINCT FROM 'ok') ORDER BY consecutive_failures DESC LIMIT 10`,
  );

  return {
    reportDate: run.report_date,
    timezone,
    metrics,
    shortlist: shortlist.rows.map((s) => ({
      title: s.title,
      employer: s.employer,
      tier: s.tier,
      verdict: s.verdict,
      fitScore: s.fit_score,
      location: s.location_text,
      salary: s.salary_text ?? formatSalary({ min: s.salary_min, max: s.salary_max, period: s.salary_period }),
      healthBenefits: s.health_benefits,
      interactionLoad: s.interaction_load,
      summary: s.summary,
      url: s.source_url,
    })),
    failures: failures.rows.map((f) => ({ task: f.kind, error: (f.last_error ?? "").slice(0, 300) })),
    openHumanActions: actions.rows,
    sourceHealth: sources.rows.map((s) => ({
      source: s.display_name,
      status: s.last_status ?? "never fetched",
      detail: s.last_error ?? (s.consecutive_failures ? `${s.consecutive_failures} consecutive failures` : ""),
    })),
  };
}

/**
 * The 09:00 briefing: the latest discovery run of the last 24 hours plus the
 * production line's last 24 hours. Every figure is a count from the database.
 */
export async function computeBriefingMetrics(db: Queryable, briefingRunId: string, timezone: string): Promise<DailyReportInput> {
  const latestDiscovery = (
    await db.query<{ id: string }>(
      `SELECT id FROM workflow_runs WHERE workflow_kind = 'daily_discovery' AND created_at > now() - interval '24 hours'
        ORDER BY created_at DESC LIMIT 1`,
    )
  ).rows[0];
  const base = await computeRunMetrics(db, latestDiscovery?.id ?? briefingRunId, timezone);
  const briefing = (
    await db.query<{ report_date: string }>(`SELECT to_char(created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS report_date FROM workflow_runs WHERE id = $1`, [briefingRunId, timezone])
  ).rows[0];
  const count = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]?.n ?? 0;
  const since = `now() - interval '24 hours'`;
  const pipeline: Record<string, number> = {
    applications_opened_24h: await count(`SELECT count(*)::int AS n FROM applications WHERE created_at > ${since} AND NOT is_test`),
    documents_generated_24h: await count(`SELECT count(*)::int AS n FROM document_versions d WHERE d.origin = 'agent_generated' AND d.created_at > ${since} AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = d.application_id AND ta.is_test)`),
    packages_passed_qa_24h: await count(`SELECT count(*)::int AS n FROM document_qa_reviews r WHERE r.verdict = 'passed' AND r.created_at > ${since} AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = r.application_id AND ta.is_test)`),
    packages_failed_qa_24h: await count(`SELECT count(*)::int AS n FROM document_qa_reviews r WHERE r.verdict = 'failed' AND r.created_at > ${since} AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = r.application_id AND ta.is_test)`),
    applications_ready_to_submit: await count(`SELECT count(*)::int AS n FROM applications WHERE status = 'ready_for_submission' AND NOT is_test`),
    applications_blocked: await count(`SELECT count(*)::int AS n FROM applications WHERE status IN ('needs_human_action', 'failed') AND NOT is_test`),
    applications_in_preparation: await count(
      `SELECT count(*)::int AS n FROM applications WHERE NOT is_test AND status IN ('qualified','researching','generating_documents','qa_pending','documents_ready','queued_for_application','preparing_application')`,
    ),
    applications_submitted_verified_24h: await count(
      `SELECT count(*)::int AS n FROM application_events WHERE to_status = 'submitted' AND created_at > ${since}`,
    ),
    applications_submitted_total: await count(`SELECT count(*)::int AS n FROM applications WHERE submitted_at IS NOT NULL AND NOT is_test`),
    agent_failures_24h: await count(`SELECT count(*)::int AS n FROM task_executions WHERE status IN ('failed', 'timed_out', 'invalid_output') AND started_at > ${since}`),
    runs_interrupted_24h: await count(`SELECT count(*)::int AS n FROM task_executions WHERE status = 'interrupted' AND started_at > ${since}`),
    employer_responses_24h: await count(
      `SELECT count(*)::int AS n FROM communications WHERE direction = 'inbound' AND classification IN ('interview_invitation','positive_response','rejection','information_request') AND created_at > ${since}`,
    ),
  };
  const failures = await db.query<{ kind: string; last_error: string | null }>(
    `SELECT kind, last_error FROM tasks WHERE status = 'failed' AND finished_at > ${since} ORDER BY finished_at DESC LIMIT 10`,
  );
  return {
    ...base,
    reportDate: briefing?.report_date ?? base.reportDate,
    metrics: { ...(latestDiscovery ? base.metrics : {}), ...pipeline },
    failures: failures.rows.map((f) => ({ task: f.kind, error: (f.last_error ?? "").slice(0, 300) })),
  };
}
