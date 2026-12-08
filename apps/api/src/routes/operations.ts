import { AGENTS } from "@ra/agents";
import { audit, recordAuthorization, FLAG_DEFAULTS, NOT_COUNTED_STATUSES, getFlags, getSettings, isValidFlag, resolveHumanAction, SCORE_WEIGHT_KEYS, SETTING_BOUNDS, withTransaction, type Db, type SystemFlags, type SystemSettings } from "@ra/database";
import type {
  AgentDto,
  DailyReportDto,
  ExecutionDto,
  MetricsDto,
  OverviewDto,
  ScheduleDto,
  SettingDto,
  ShortlistItemDto,
  SourceDto,
  SystemDto,
  TaskDto,
} from "@ra/shared/api-types";
import { Router } from "express";
import { submissionLadder } from "../orchestrator/funnel.js";
import { z } from "zod";
import type { Orchestrator } from "../orchestrator/loop.js";
import { nextRunAt, validateCron } from "../orchestrator/scheduler.js";
import { startWorkflowRun } from "../orchestrator/workflow.js";
import { WORKFLOW_KINDS, type WorkflowKind } from "@ra/shared";
import { ACTION_SQL, iso, JOB_LIST_SQL, toAction, toEvaluation, toJobListItem, toWorker, toWorkflowRun, WORKFLOW_RUN_SQL } from "./mappers.js";

const MODEL = z.string().regex(/^[a-z0-9.[\]-]+$/i, "Use a Claude Code model alias (fable, opus, sonnet, haiku) or full model id").max(60);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toReport(r: any): DailyReportDto {
  return {
    id: r.id,
    reportDate: typeof r.report_date === "string" ? r.report_date : new Date(r.report_date).toISOString().slice(0, 10),
    workflowRunId: r.workflow_run_id,
    headline: r.headline,
    contentMd: r.content_md,
    metrics: r.metrics,
    modelUsed: r.model_used,
    createdAt: iso(r.created_at)!,
  };
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toExecution(r: any): ExecutionDto {
  return {
    id: r.id,
    taskId: r.task_id,
    taskKind: r.kind,
    workflowRunId: r.workflow_run_id,
    attempt: r.attempt,
    executor: r.executor,
    agentKey: r.agent_key,
    agentName: r.display_name ?? null,
    modelRequested: r.model_requested,
    modelsUsed: r.models_used ?? [],
    authSource: r.auth_source,
    status: r.status,
    startedAt: iso(r.started_at)!,
    finishedAt: iso(r.finished_at),
    durationMs: r.duration_ms,
    numTurns: r.num_turns,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    cacheReadTokens: r.cache_read_tokens,
    notionalCostUsd: r.notional_cost_usd,
    errorMessage: r.error_message,
    resultExcerpt: r.result_excerpt,
  };
}

const EXECUTION_SQL = `
  SELECT x.*, t.kind, t.workflow_run_id, a.display_name
    FROM task_executions x JOIN tasks t ON t.id = x.task_id
    LEFT JOIN agent_configs a ON a.agent_key = x.agent_key`;

async function loadSchedules(db: Db): Promise<ScheduleDto[]> {
  const { rows } = await db.query(`SELECT * FROM schedules ORDER BY key`);
  return rows.map((s) => ({
    id: s.id,
    key: s.key,
    label: s.label,
    cronExpression: s.cron_expression,
    timezone: s.timezone,
    enabled: s.enabled,
    lastFiredFor: iso(s.last_fired_for),
    nextRunAt: s.enabled ? iso(nextRunAt(s.cron_expression, s.timezone)) : null,
  }));
}

async function loadShortlist(db: Db, limit: number): Promise<ShortlistItemDto[]> {
  const { rows } = await db.query(
    `SELECT x.*, ev2.model_verdict, ev2.interaction_load, ev2.health_benefits, ev2.stability, ev2.location_eligibility,
            ev2.compensation_assessment, ev2.guard_adjustments, ev2.summary, ev2.rubric_version, ev2.recommended_master_resume,
            ev2.created_at AS evaluated_at, ev2.score_breakdown, ev2.requirement_assessments, ev2.employer_legitimacy, ev2.credibility,
            (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind = 'missing_information') AS missing_count,
            (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind IN ('gap', 'hard_disqualifier')) AS gap_count,
            (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind = 'confirmed_qualification') AS confirmed_count,
            (SELECT a.status FROM applications a WHERE a.job_id = x.id LIMIT 1) AS application_status
       FROM (${JOB_LIST_SQL} WHERE j.pipeline_status = 'shortlisted' AND j.is_active AND NOT j.is_test) x
       JOIN job_evaluations ev2 ON ev2.job_id = x.id AND ev2.is_current
      ORDER BY x.qualification_score DESC NULLS LAST, x.tier, x.fit_score DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({
    ...toJobListItem(r),
    evaluation: (() => {
      const { findings: _none, ...ev } = toEvaluation({ ...r, created_at: r.evaluated_at }, []);
      return { ...ev, missingInfoCount: r.missing_count, gapCount: r.gap_count, confirmedCount: r.confirmed_count };
    })(),
    applicationStatus: r.application_status,
  }));
}

async function usageBlocks(db: Db) {
  const { rows } = await db.query(
    `SELECT scope, blocked_until, message FROM usage_blocks WHERE cleared_at IS NULL AND blocked_until > now() ORDER BY blocked_until`,
  );
  return rows.map((b) => ({ scope: b.scope, blockedUntil: iso(b.blocked_until)!, message: b.message }));
}


async function pipelineOverview(db: Db, timezone: string): Promise<OverviewDto["pipeline"]> {
  const n = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params)).rows[0]?.n ?? 0;
  const today = `(date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)`;
  const activity = await db.query<{ created_at: Date; actor: string; event_type: string; to_status: string | null; application_id: string; title: string; employer: string }>(
    `SELECT ev.created_at, ev.actor, ev.event_type, ev.to_status, ev.application_id, j.title, e.name AS employer
       FROM application_events ev JOIN applications a ON a.id = ev.application_id JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = j.employer_id
      WHERE ev.created_at > now() - interval '24 hours' AND NOT a.is_test
      ORDER BY ev.created_at DESC LIMIT 25`,
  );
  return {
    discoveredToday: await n(`SELECT count(*)::int AS n FROM jobs WHERE first_seen_at >= ${today} AND pipeline_status <> 'prescreen_rejected' AND NOT is_test`, [timezone]),
    qualifiedToday: await n(
      `SELECT count(*)::int AS n FROM job_evaluations ev JOIN jobs j ON j.id = ev.job_id
        WHERE ev.created_at >= ${today} AND ev.is_current AND ev.routing IN ('priority', 'secondary') AND NOT j.is_test`,
      [timezone],
    ),
    documentsGenerated24h: await n(`SELECT count(*)::int AS n FROM document_versions d JOIN applications a ON a.id = d.application_id WHERE d.created_at > now() - interval '24 hours' AND NOT a.is_test`),
    packagesPassedQa24h: await n(`SELECT count(*)::int AS n FROM document_qa_reviews r JOIN applications a ON a.id = r.application_id WHERE r.verdict = 'passed' AND r.created_at > now() - interval '24 hours' AND NOT a.is_test`),
    applicationsInPreparation: await n(
      `SELECT count(*)::int AS n FROM applications WHERE NOT is_test AND status IN ('qualified','researching','generating_documents','qa_pending','documents_ready','queued_for_application','preparing_application')`,
    ),
    applicationsReady: await n(`SELECT count(*)::int AS n FROM applications WHERE status = 'ready_for_submission' AND NOT is_test`),
    applicationsBlocked: await n(`SELECT count(*)::int AS n FROM applications WHERE status IN ('needs_human_action', 'failed') AND NOT is_test`),
    submittedVerified: await n(`SELECT count(*)::int AS n FROM applications WHERE status IN ('submitted','employer_responded','interview_requested','rejected_by_employer','offer_received') AND NOT is_test`),
    submittedUnverified: await n(`SELECT count(*)::int AS n FROM applications WHERE status = 'submission_unverified' AND NOT is_test`),
    agentFailures24h: await n(`SELECT count(*)::int AS n FROM task_executions WHERE status IN ('failed', 'timed_out', 'invalid_output') AND started_at > now() - interval '24 hours'`),
    ladder: await submissionLadder(db),
    interruptions24h: await n(`SELECT count(*)::int AS n FROM task_executions WHERE status = 'interrupted' AND started_at > now() - interval '24 hours'`),
    activity: activity.rows.map((r) => ({
      at: iso(r.created_at)!,
      actor: r.actor,
      label: `${r.title} at ${r.employer}: ${r.to_status ? r.to_status.replace(/_/g, " ") : r.event_type.replace(/_/g, " ")}`,
      applicationId: r.application_id,
    })),
  };
}

export function operationsRouter(db: Db, orchestrator: Orchestrator, timezone: string, version: string): Router {
  const router = Router();
  const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params)).rows[0]?.n ?? 0;

  // ---------------------------------------------------------------- overview
  router.get("/overview", async (_req, res) => {
    const settings = await getSettings(db);
    const [workers, lastRun, report, failures, schedules] = await Promise.all([
      db.query(`SELECT * FROM workers WHERE revoked_at IS NULL AND executor_type = 'claude_code_worker' ORDER BY last_heartbeat_at DESC NULLS LAST LIMIT 1`),
      db.query(`${WORKFLOW_RUN_SQL} ORDER BY w.created_at DESC LIMIT 1`),
      db.query(`SELECT * FROM daily_reports ORDER BY created_at DESC LIMIT 1`),
      db.query(
        `SELECT id, kind, last_error, COALESCE(finished_at, updated_at) AS at FROM tasks
          WHERE status = 'failed' AND updated_at > now() - interval '7 days' ORDER BY updated_at DESC LIMIT 5`,
      ),
      loadSchedules(db),
    ]);
    const nextRuns = schedules.map((s) => s.nextRunAt).filter((x): x is string => Boolean(x)).sort();
    const overview: OverviewDto = {
      generatedAt: new Date().toISOString(),
      timezone,
      worker: workers.rows[0] ? toWorker(workers.rows[0], settings.worker_offline_after_seconds) : null,
      lastRun: lastRun.rows[0] ? toWorkflowRun(lastRun.rows[0]) : null,
      nextScheduledRun: nextRuns[0] ?? null,
      counts: {
        jobsActive: await count(`SELECT count(*)::int AS n FROM jobs WHERE is_active AND pipeline_status <> 'prescreen_rejected'`),
        newJobs7d: await count(`SELECT count(*)::int AS n FROM jobs WHERE first_seen_at > now() - interval '7 days' AND pipeline_status <> 'prescreen_rejected'`),
        awaitingTriage: await count(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'awaiting_triage' AND is_active`),
        awaitingEvaluation: await count(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'awaiting_evaluation' AND is_active`),
        shortlisted: await count(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'shortlisted' AND is_active`),
        shortlistedTop: await count(
          `SELECT count(*)::int AS n FROM jobs j JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current
            WHERE j.pipeline_status = 'shortlisted' AND j.is_active AND ev.routing = 'priority'`,
        ),
        applicationsReady: await count(`SELECT count(*)::int AS n FROM applications WHERE status = 'ready_for_submission' AND NOT is_test`),
        applicationsSubmitted: await count(`SELECT count(*)::int AS n FROM applications WHERE submitted_at IS NOT NULL AND NOT is_test`),
        openHumanActions: await count(`SELECT count(*)::int AS n FROM human_actions h WHERE h.status = 'open' AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = h.application_id AND ta.is_test)`),
        highPriorityActions: await count(`SELECT count(*)::int AS n FROM human_actions h WHERE h.status = 'open' AND h.priority = 'high' AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = h.application_id AND ta.is_test)`),
      },
      funnel7d: {
        inScope: await count(`SELECT count(*)::int AS n FROM jobs WHERE first_seen_at > now() - interval '7 days' AND pipeline_status <> 'prescreen_rejected'`),
        triaged: await count(`SELECT count(DISTINCT job_id)::int AS n FROM job_triage_decisions WHERE created_at > now() - interval '7 days'`),
        advanced: await count(`SELECT count(DISTINCT job_id)::int AS n FROM job_triage_decisions WHERE decision = 'advance' AND created_at > now() - interval '7 days'`),
        evaluated: await count(`SELECT count(DISTINCT job_id)::int AS n FROM job_evaluations WHERE created_at > now() - interval '7 days'`),
        shortlisted: await count(
          `SELECT count(*)::int AS n FROM job_evaluations ev JOIN jobs j ON j.id = ev.job_id
            WHERE ev.is_current AND ev.created_at > now() - interval '7 days' AND j.pipeline_status = 'shortlisted'`,
        ),
      },
      latestReport: report.rows[0] ? toReport(report.rows[0]) : null,
      topShortlist: await loadShortlist(db, 5),
      usageBlocks: await usageBlocks(db),
      recentFailures: failures.rows.map((f) => ({ taskId: f.id, kind: f.kind, error: f.last_error, at: iso(f.at)! })),
      pipeline: await pipelineOverview(db, timezone),
    };
    res.json(overview);
  });

  // ------------------------------------------------------- workflow runs
  router.get("/workflow-runs", async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(100).default(20).parse(req.query.limit);
    const { rows } = await db.query(`${WORKFLOW_RUN_SQL} ORDER BY w.created_at DESC LIMIT $1`, [limit]);
    res.json({ items: rows.map(toWorkflowRun) });
  });

  router.post("/workflow-runs", async (req, res) => {
    const kind = z.enum(WORKFLOW_KINDS).default("daily_discovery").parse(req.body?.kind) as WorkflowKind;
    const result = await startWorkflowRun(db, { trigger: "manual", idempotencyKey: `manual:${crypto.randomUUID()}`, kind });
    if (!result.started) {
      res.status(409).json({ error: `Not started: ${result.reason}.`, workflowRunId: result.workflowRunId });
      return;
    }
    await audit(db, { actorType: "user", action: "workflow.manual_start", entityType: "workflow_run", entityId: result.workflowRunId });
    orchestrator.nudge(result.workflowRunId!);
    res.status(201).json({ workflowRunId: result.workflowRunId });
  });

  router.get("/workflow-runs/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const run = (await db.query(`${WORKFLOW_RUN_SQL} WHERE w.id = $1`, [id])).rows[0];
    if (!run) {
      res.status(404).json({ error: "Run not found." });
      return;
    }
    const tasks = await db.query(
      `SELECT t.*, COALESCE(array_agg(d.depends_on_task_id) FILTER (WHERE d.depends_on_task_id IS NOT NULL), '{}') AS depends_on
         FROM tasks t LEFT JOIN task_dependencies d ON d.task_id = t.id
        WHERE t.workflow_run_id = $1 GROUP BY t.id ORDER BY t.created_at`,
      [id],
    );
    const executions = await db.query(`${EXECUTION_SQL} WHERE t.workflow_run_id = $1 ORDER BY x.started_at`, [id]);
    const taskDtos: TaskDto[] = tasks.rows.map((t) => ({
      id: t.id, kind: t.kind, agentKey: t.agent_key, status: t.status, priority: t.priority, attempts: t.attempts,
      maxAttempts: t.max_attempts, notBefore: iso(t.not_before)!, lastError: t.last_error, lastErrorKind: t.last_error_kind,
      createdAt: iso(t.created_at)!, finishedAt: iso(t.finished_at), dependsOn: t.depends_on,
      outputSummary: t.kind === "discovery_fetch" || t.kind === "daily_report" || t.kind === "recruiter_triage" || t.kind === "eligibility_evaluation" ? t.output : null,
    }));
    res.json({ run: toWorkflowRun(run), tasks: taskDtos, executions: executions.rows.map(toExecution) });
  });

  router.post("/tasks/:id/retry", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { rowCount } = await db.query(
      `UPDATE tasks t SET status = 'queued', max_attempts = t.attempts + 1, not_before = now(), finished_at = NULL
         FROM workflow_runs w
        WHERE t.id = $1 AND w.id = t.workflow_run_id AND w.status = 'running' AND t.status IN ('failed', 'cancelled')
          AND t.attempts < 10`,
      [id],
    );
    if (!rowCount) {
      res.status(409).json({ error: "Only failed or cancelled tasks of a run still in progress, with fewer than 10 attempts, can be retried. Start a new run instead." });
      return;
    }
    await audit(db, { actorType: "user", action: "task.retry", entityType: "task", entityId: id });
    res.json({ ok: true });
  });

  router.post("/tasks/:id/cancel", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { rows } = await db.query<{ workflow_run_id: string }>(
      `UPDATE tasks SET status = 'cancelled', finished_at = now(), last_error = 'Cancelled by user'
        WHERE id = $1 AND status IN ('queued', 'deferred') RETURNING workflow_run_id`,
      [id],
    );
    if (!rows[0]) {
      res.status(409).json({ error: "Only queued or paused tasks can be cancelled." });
      return;
    }
    await audit(db, { actorType: "user", action: "task.cancelled", entityType: "task", entityId: id });
    orchestrator.nudge(rows[0].workflow_run_id);
    res.json({ ok: true });
  });

  // ------------------------------------------------------- agent activity
  router.get("/executions", async (req, res) => {
    const q = z
      .object({ agent: z.string().optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(req.query);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.agent) {
      params.push(q.agent);
      where.push(`x.agent_key = $${params.length}`);
    }
    if (q.status) {
      params.push(q.status);
      where.push(`x.status = $${params.length}`);
    }
    params.push(q.limit);
    const { rows } = await db.query(
      `${EXECUTION_SQL} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY x.started_at DESC LIMIT $${params.length}`,
      params,
    );
    res.json({ items: rows.map(toExecution) });
  });

  // ------------------------------------------------------- human actions
  router.get("/human-actions", async (req, res) => {
    const status = z.enum(["open", "resolved", "dismissed", "all"]).default("open").parse(req.query.status);
    const { rows } = await db.query(
      `${ACTION_SQL} ${status === "all" ? "" : "WHERE h.status = $1"} ${status === "open" && req.query.includeDeferred !== "true" ? "AND (h.deferred_until IS NULL OR h.deferred_until <= now())" : ""}
        ORDER BY CASE h.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, h.created_at DESC LIMIT 200`,
      status === "all" ? [] : [status],
    );
    res.json({ items: rows.map(toAction) });
  });

  router.post("/human-actions/:id/:verb", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const verb = z.enum(["resolve", "dismiss"]).parse(req.params.verb);
    const { note } = z.object({ note: z.string().max(1000).optional() }).parse(req.body);
    const open = (await db.query<{ status: string }>(`SELECT status FROM human_actions WHERE id = $1`, [id])).rows[0];
    if (!open || open.status !== "open") {
      res.status(409).json({ error: "This action is no longer open." });
      return;
    }
    // Resolving an application's action resumes that application at the step it names.
    const result = await withTransaction(db, (client) => resolveHumanAction(client, id, { verb, note: note ?? null, actor: "walid" }));
    await audit(db, { actorType: "user", action: `human_action.${verb}`, entityType: "human_action", entityId: id, details: { ...result } });
    if (result.resumedApplicationId) orchestrator.nudge(null);
    res.json({ ok: true, ...result });
  });

  // ------------------------------------------------------- agents
  router.get("/agents", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT a.*,
              (SELECT count(*)::int FROM task_executions x WHERE x.agent_key = a.agent_key
                  AND x.started_at >= (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)
                  AND x.status NOT IN (${NOT_COUNTED_STATUSES})) AS runs_today,
              (SELECT x.started_at FROM task_executions x WHERE x.agent_key = a.agent_key ORDER BY x.started_at DESC LIMIT 1) AS last_run_at,
              (SELECT x.status FROM task_executions x WHERE x.agent_key = a.agent_key ORDER BY x.started_at DESC LIMIT 1) AS last_run_status,
              (SELECT jsonb_build_object('taskId', t.id, 'kind', t.kind, 'model', x.model_requested, 'startedAt', x.started_at, 'applicationId', t.application_id)
                 FROM tasks t LEFT JOIN task_executions x ON x.id = t.lease_execution_id
                WHERE t.agent_key = a.agent_key AND t.status = 'leased' ORDER BY x.started_at DESC NULLS LAST LIMIT 1) AS current_task,
              (SELECT jsonb_build_object('message', left(x.error_message, 500), 'at', x.finished_at) FROM task_executions x
                WHERE x.agent_key = a.agent_key AND x.status IN ('failed', 'timed_out', 'invalid_output', 'auth_error') ORDER BY x.started_at DESC LIMIT 1) AS last_error,
              (SELECT avg(x.duration_ms)::int FROM task_executions x WHERE x.agent_key = a.agent_key AND x.status = 'succeeded' AND x.started_at > now() - interval '7 days') AS avg_duration,
              (SELECT count(*)::int FROM task_executions x WHERE x.agent_key = a.agent_key AND x.status IN ('failed', 'timed_out', 'invalid_output') AND x.started_at > now() - interval '7 days') AS failures_7d,
              (SELECT count(*)::int FROM task_executions x WHERE x.agent_key = a.agent_key AND x.status = 'interrupted' AND x.started_at > now() - interval '7 days') AS interruptions_7d
         FROM agent_configs a ORDER BY a.phase, a.group_key, a.display_name`,
      [timezone],
    );
    const items: AgentDto[] = rows.map((a) => {
      const def = AGENTS.find((d) => d.key === a.agent_key);
      return {
        key: a.agent_key, group: a.group_key, displayName: a.display_name, description: a.description, phase: a.phase,
        taskKind: def?.taskKind ?? null, model: a.model, fallbackModel: a.fallback_model, effort: a.effort, enabled: a.enabled,
        maxConcurrency: a.max_concurrency, timeoutSeconds: a.timeout_seconds, maxTurns: a.max_turns, dailyRunLimit: a.daily_run_limit,
        tools: a.tools, permissions: def?.permissions ?? { allowed: [], forbidden: [] }, evaluationCriteria: def?.evaluationCriteria ?? [],
        runsToday: a.runs_today, lastRunAt: iso(a.last_run_at), lastRunStatus: a.last_run_status, updatedAt: iso(a.updated_at)!,
        escalationModel: def?.escalationModel ?? null,
        currentTask: a.current_task ? { ...a.current_task, startedAt: iso(a.current_task.startedAt) } : null,
        lastError: a.last_error?.message ? { message: a.last_error.message, at: iso(a.last_error.at) ?? "" } : null,
        avgDurationMs7d: a.avg_duration ?? null,
        failures7d: a.failures_7d ?? 0,
        interruptions7d: a.interruptions_7d ?? 0,
      };
    });
    res.json({ items });
  });

  router.patch("/agents/:key", async (req, res) => {
    const key = z.string().parse(req.params.key);
    const body = z
      .object({
        model: MODEL.optional(),
        fallbackModel: MODEL.nullable().optional(),
        effort: z.enum(["low", "medium", "high", "xhigh", "max"]).nullable().optional(),
        enabled: z.boolean().optional(),
        maxConcurrency: z.number().int().min(1).max(8).optional(),
        timeoutSeconds: z.number().int().min(30).max(3600).optional(),
        maxTurns: z.number().int().min(1).max(50).optional(),
        dailyRunLimit: z.number().int().min(0).max(500).optional(),
      })
      .parse(req.body);
    const def = AGENTS.find((d) => d.key === key);
    if (!def) {
      res.status(404).json({ error: "Unknown agent." });
      return;
    }
    if (body.enabled && !def.taskKind) {
      res.status(409).json({ error: `${def.displayName} is a Phase 2 agent: its task type does not exist yet, so enabling it would do nothing.` });
      return;
    }
    const columns: [string, unknown][] = [
      ["model", body.model], ["fallback_model", body.fallbackModel], ["effort", body.effort], ["enabled", body.enabled],
      ["max_concurrency", body.maxConcurrency], ["timeout_seconds", body.timeoutSeconds], ["max_turns", body.maxTurns],
      ["daily_run_limit", body.dailyRunLimit],
    ];
    const sets = columns.filter(([, v]) => v !== undefined);
    if (sets.length) {
      await db.query(
        `UPDATE agent_configs SET ${sets.map(([c], i) => `${c} = $${i + 2}`).join(", ")} WHERE agent_key = $1`,
        [key, ...sets.map(([, v]) => v)],
      );
      await audit(db, { actorType: "user", action: "agent.updated", entityType: "agent", entityId: key, details: Object.fromEntries(sets) });
    }
    res.json({ ok: true });
  });

  // ------------------------------------------------------- scheduling
  router.get("/schedules", async (_req, res) => {
    res.json({ items: await loadSchedules(db) });
  });

  router.patch("/schedules/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = z
      .object({ cronExpression: z.string().max(100).optional(), timezone: z.string().max(60).optional(), enabled: z.boolean().optional() })
      .parse(req.body);
    const current = (await db.query(`SELECT cron_expression, timezone FROM schedules WHERE id = $1`, [id])).rows[0];
    if (!current) {
      res.status(404).json({ error: "Schedule not found." });
      return;
    }
    const cron = body.cronExpression ?? current.cron_expression;
    const tz = body.timezone ?? current.timezone;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
    } catch {
      res.status(400).json({ error: `Unknown timezone "${tz}".` });
      return;
    }
    const problem = validateCron(cron, tz);
    if (problem) {
      res.status(400).json({ error: `Invalid schedule: ${problem}` });
      return;
    }
    // Moving a schedule must not trigger an immediate catch-up run.
    await db.query(
      `UPDATE schedules SET cron_expression = $2, timezone = $3, enabled = COALESCE($4, enabled),
              last_fired_for = CASE WHEN $2 <> cron_expression OR $3 <> timezone THEN now() ELSE last_fired_for END
        WHERE id = $1`,
      [id, cron, tz, body.enabled ?? null],
    );
    await audit(db, { actorType: "user", action: "schedule.updated", entityType: "schedule", entityId: id, details: body });
    res.json({ ok: true });
  });

  router.get("/settings", async (_req, res) => {
    const { rows } = await db.query(`SELECT key, value, description FROM system_settings ORDER BY key`);
    const items: SettingDto[] = rows
      .filter((r) => r.key in SETTING_BOUNDS)
      .map((r) => {
        const [min, max] = SETTING_BOUNDS[r.key as keyof SystemSettings];
        return { key: r.key, value: r.value, description: r.description, min, max };
      });
    res.json({ items, flags: await getFlags(db), flagDescriptions: Object.fromEntries(rows.filter((r) => r.key in FLAG_DEFAULTS).map((r) => [r.key, r.description])) });
  });

  router.patch("/settings", async (req, res) => {
    const raw = z.record(z.string(), z.union([z.number().int(), z.boolean(), z.string().max(20)])).parse(req.body);
    const flags: Partial<SystemFlags> = {};
    const body: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (key === "rollout_stage") {
        res.status(400).json({ error: "The rollout stage changes only through Autonomy, where each change is authorized and logged." });
        return;
      }
      if (key in FLAG_DEFAULTS) {
        if (!isValidFlag(key as keyof SystemFlags, value)) {
          res.status(400).json({ error: `Invalid value for ${key}.` });
          return;
        }
        (flags as Record<string, unknown>)[key] = value;
      } else if (typeof value === "number") body[key] = value;
      else {
        res.status(400).json({ error: `${key} must be a number.` });
        return;
      }
    }
    // Score weights are points out of 100 and thresholds must stay ordered.
    const current = await getSettings(db);
    const next = { ...current, ...body } as SystemSettings;
    const weightSum = SCORE_WEIGHT_KEYS.reduce((sum, k) => sum + next[k], 0);
    if (SCORE_WEIGHT_KEYS.some((k) => k in body) && weightSum !== 100) {
      res.status(400).json({ error: `Score weights must add up to 100 (they add up to ${weightSum}).` });
      return;
    }
    if (next.score_secondary_threshold >= next.score_priority_threshold) {
      res.status(400).json({ error: "The secondary threshold must be below the priority threshold." });
      return;
    }
    for (const [key, value] of Object.entries(body)) {
      const bounds = SETTING_BOUNDS[key as keyof SystemSettings];
      if (!bounds) {
        res.status(400).json({ error: `Unknown setting ${key}.` });
        return;
      }
      if (value < bounds[0] || value > bounds[1]) {
        res.status(400).json({ error: `${key} must be between ${bounds[0]} and ${bounds[1]}.` });
        return;
      }
    }
    for (const [key, value] of Object.entries({ ...body, ...flags })) {
      await db.query(`UPDATE system_settings SET value = $2::jsonb WHERE key = $1`, [key, JSON.stringify(value)]);
    }
    await audit(db, { actorType: "user", action: "settings.updated", details: { ...body, ...flags } });
    if ("mcp_enabled" in flags) {
      await recordAuthorization(db, { action: "mcp_enabled", scope: "global", decision: flags.mcp_enabled ? "granted" : "revoked", grantedBy: "walid" });
    }
    if ("allow_fable_unattended" in flags) {
      await recordAuthorization(db, { action: "allow_fable_unattended", scope: "global", decision: flags.allow_fable_unattended ? "granted" : "revoked", grantedBy: "walid" });
    }
    res.json({ ok: true });
  });

  // ------------------------------------------------------- discovery sources
  router.get("/sources", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT s.*, (SELECT count(DISTINCT p.job_id)::int FROM job_postings p JOIN jobs j ON j.id = p.job_id
                     WHERE p.source_id = s.id AND p.is_active AND j.pipeline_status <> 'prescreen_rejected') AS active_jobs
         FROM discovery_sources s ORDER BY s.enabled DESC, s.display_name`,
    );
    const items: SourceDto[] = rows.map((s) => ({
      id: s.id, adapter: s.adapter, boardToken: s.board_token, displayName: s.display_name, enabled: s.enabled, origin: s.origin,
      lastFetchedAt: iso(s.last_fetched_at), lastStatus: s.last_status, lastError: s.last_error, lastPostingCount: s.last_posting_count,
      lastRelevantCount: s.last_relevant_count, consecutiveFailures: s.consecutive_failures, activeJobs: s.active_jobs,
      fetchCount: s.fetch_count, successCount: s.success_count, lastSuccessAt: iso(s.last_success_at),
      reliability: s.fetch_count > 0 ? Math.round((s.success_count / s.fetch_count) * 100) / 100 : null,
    }));
    res.json({ items });
  });

  router.post("/sources", async (req, res) => {
    const body = z
      .object({
        adapter: z.enum(["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "jsonld"]),
        boardToken: z.string().max(300).refine((t) => /^[A-Za-z0-9._-]{1,80}$/.test(t) || /^https:\/\/\S+$/.test(t), "Use the board identifier from the board URL (or a careers page URL for schema.org sources)"),
        displayName: z.string().min(1).max(80),
      })
      .parse(req.body);
    try {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO discovery_sources (adapter, board_token, display_name, origin) VALUES ($1, $2, $3, 'manual') RETURNING id`,
        [body.adapter, body.boardToken, body.displayName],
      );
      await audit(db, { actorType: "user", action: "source.added", entityType: "discovery_source", entityId: rows[0]!.id, details: body });
      res.status(201).json({ id: rows[0]!.id });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        res.status(409).json({ error: "That board is already a source." });
        return;
      }
      throw err;
    }
  });

  router.patch("/sources/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.query(`UPDATE discovery_sources SET enabled = $2, consecutive_failures = CASE WHEN $2 THEN 0 ELSE consecutive_failures END WHERE id = $1`, [id, enabled]);
    await audit(db, { actorType: "user", action: enabled ? "source.enabled" : "source.disabled", entityType: "discovery_source", entityId: id });
    res.json({ ok: true });
  });

  // ------------------------------------------------------- reports & metrics
  router.get("/reports", async (_req, res) => {
    const { rows } = await db.query(`SELECT * FROM daily_reports ORDER BY created_at DESC LIMIT 60`);
    res.json({ items: rows.map(toReport) });
  });

  router.get("/metrics", async (req, res) => {
    const days = z.coerce.number().int().min(1).max(365).default(30).parse(req.query.days);
    const since = `now() - make_interval(days => $1)`;
    const snapshots = await db.query(
      `SELECT to_char(snapshot_date, 'YYYY-MM-DD') AS date, jsonb_object_agg(metric_key, value) AS metrics
         FROM metric_snapshots WHERE snapshot_date > (now() - make_interval(days => $1))::date
        GROUP BY snapshot_date ORDER BY snapshot_date`,
      [days],
    );
    const c = (sql: string) => count(sql, [days]);
    const metrics: MetricsDto = {
      days,
      snapshots: snapshots.rows.map((r) => ({ date: r.date, metrics: r.metrics })),
      funnel: {
        discovered: await c(`SELECT count(*)::int AS n FROM jobs WHERE first_seen_at > ${since}`),
        inScope: await c(`SELECT count(*)::int AS n FROM jobs WHERE first_seen_at > ${since} AND pipeline_status <> 'prescreen_rejected'`),
        triaged: await c(`SELECT count(DISTINCT job_id)::int AS n FROM job_triage_decisions WHERE created_at > ${since}`),
        advanced: await c(`SELECT count(DISTINCT job_id)::int AS n FROM job_triage_decisions WHERE decision = 'advance' AND created_at > ${since}`),
        evaluated: await c(`SELECT count(DISTINCT job_id)::int AS n FROM job_evaluations WHERE created_at > ${since}`),
        shortlisted: await c(
          `SELECT count(*)::int AS n FROM job_evaluations ev JOIN jobs j ON j.id = ev.job_id
            WHERE ev.is_current AND ev.created_at > ${since} AND j.pipeline_status = 'shortlisted'`,
        ),
        applications: await c(`SELECT count(*)::int AS n FROM applications WHERE created_at > ${since}`),
        submitted: await c(`SELECT count(*)::int AS n FROM applications WHERE submitted_at > ${since}`),
      },
      byCategory: (
        await db.query(
          `SELECT c.label AS category,
                  count(j.id) FILTER (WHERE j.pipeline_status <> 'prescreen_rejected')::int AS in_scope,
                  count(ev.id)::int AS evaluated,
                  count(j.id) FILTER (WHERE j.pipeline_status = 'shortlisted')::int AS shortlisted
             FROM job_categories c
             LEFT JOIN jobs j ON j.category_key = c.key AND j.first_seen_at > ${since}
             LEFT JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current
            GROUP BY c.label, c.sort_order ORDER BY c.sort_order`,
          [days],
        )
      ).rows.map((r) => ({ category: r.category, inScope: r.in_scope, evaluated: r.evaluated, shortlisted: r.shortlisted })),
      bySource: (
        await db.query(
          `SELECT s.display_name AS source,
                  count(DISTINCT j.id) FILTER (WHERE j.pipeline_status <> 'prescreen_rejected')::int AS in_scope,
                  count(DISTINCT j.id) FILTER (WHERE j.pipeline_status = 'shortlisted')::int AS shortlisted
             FROM discovery_sources s JOIN job_postings p ON p.source_id = s.id JOIN jobs j ON j.id = p.job_id
            WHERE j.first_seen_at > ${since}
            GROUP BY s.display_name HAVING count(DISTINCT j.id) FILTER (WHERE j.pipeline_status <> 'prescreen_rejected') > 0
            ORDER BY shortlisted DESC, in_scope DESC LIMIT 15`,
          [days],
        )
      ).rows.map((r) => ({ source: r.source, inScope: r.in_scope, shortlisted: r.shortlisted })),
      agentUsage: (
        await db.query(
          `SELECT x.agent_key, a.display_name, count(*)::int AS runs,
                  count(*) FILTER (WHERE x.status = 'succeeded')::int AS succeeded,
                  count(*) FILTER (WHERE x.status NOT IN ('succeeded', 'running', 'released'))::int AS failed,
                  avg(x.duration_ms)::int AS avg_ms, COALESCE(sum(x.input_tokens), 0)::int AS input_tokens,
                  COALESCE(sum(x.output_tokens), 0)::int AS output_tokens
             FROM task_executions x JOIN agent_configs a ON a.agent_key = x.agent_key
            WHERE x.started_at > ${since}
            GROUP BY x.agent_key, a.display_name ORDER BY runs DESC`,
          [days],
        )
      ).rows.map((r) => ({
        agentKey: r.agent_key, agentName: r.display_name, runs: r.runs, succeeded: r.succeeded, failed: r.failed,
        avgDurationMs: r.avg_ms, inputTokens: r.input_tokens, outputTokens: r.output_tokens,
      })),
      guardAdjustments: (
        await db.query(
          `SELECT adj AS adjustment, count(*)::int AS n FROM job_evaluations ev, unnest(ev.guard_adjustments) adj
            WHERE ev.created_at > ${since} GROUP BY adj ORDER BY n DESC LIMIT 10`,
          [days],
        )
      ).rows.map((r) => ({ adjustment: r.adjustment, count: r.n })),
    };
    res.json(metrics);
  });

  // ------------------------------------------------------- system health
  router.get("/system", async (_req, res) => {
    const settings = await getSettings(db);
    const [workers, queue, migrations, audits, candidate] = await Promise.all([
      db.query(`SELECT * FROM workers WHERE revoked_at IS NULL AND executor_type = 'claude_code_worker' ORDER BY name`),
      db.query(`SELECT status, count(*)::int AS n FROM tasks WHERE status IN ('queued', 'leased', 'deferred') GROUP BY status`),
      db.query(`SELECT name FROM schema_migrations ORDER BY name`),
      db.query(`SELECT occurred_at, actor_type, action, entity_type, entity_id FROM audit_log ORDER BY id DESC LIMIT 25`),
      db.query(`SELECT 1 FROM candidate_source_documents WHERE kind = 'career_truth' AND is_current LIMIT 1`),
    ]);
    const failed24h = await count(`SELECT count(*)::int AS n FROM tasks WHERE status = 'failed' AND updated_at > now() - interval '24 hours'`);
    const system: SystemDto = {
      serverTime: new Date().toISOString(),
      timezone,
      version,
      database: { ok: true, migrations: migrations.rows.map((m) => m.name) },
      workers: workers.rows.map((w) => toWorker(w, settings.worker_offline_after_seconds)),
      queue: { ...Object.fromEntries(queue.rows.map((q) => [q.status, q.n])), failed_24h: failed24h },
      usageBlocks: await usageBlocks(db),
      schedules: await loadSchedules(db),
      candidateImported: candidate.rows.length > 0,
      recentAudit: audits.rows.map((a) => ({ at: iso(a.occurred_at)!, actorType: a.actor_type, action: a.action, entityType: a.entity_type, entityId: a.entity_id })),
    };
    res.json(system);
  });

  return router;
}
