import { formatSalary } from "@ra/shared";
import type { JobListItemDto, WorkerStatusDto, WorkflowRunDto } from "@ra/shared/api-types";

export const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

/** SELECT list + joins producing a JobListItemDto row. */
export const JOB_LIST_SQL = `
  SELECT j.id, j.title, e.name AS employer, j.category_key, j.location_text, j.workplace_type, j.remote_scope,
         j.employment_type, j.salary_min, j.salary_max, j.salary_period, j.salary_currency, j.salary_text,
         j.posted_at, j.first_seen_at, j.last_seen_at, j.is_active, j.pipeline_status, j.prescreen_score,
         j.prescreen_reasons, p.source_url, s.adapter, ev.verdict, ev.tier, ev.fit_score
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
