import { assertTaskKindRunnable, classifyFailure, type ExecutionReport, type FailRequest, type FailureClass, type TaskKind } from "@ra/shared";
import { audit, openHumanAction } from "./audit.js";
import { withTransaction, type Db, type DbClient, type Queryable } from "./pool.js";

// Postgres-backed work queue.
//
// Guarantees:
// - A task is leased by at most one worker at a time (advisory lock around
//   claim + row lock), and only that lease token can complete or fail it.
// - Results are applied in the same transaction that marks the task done, so a
//   crash never leaves half-applied output behind.
// - Every ended attempt is classified (infrastructure, subscription, model,
//   validation, task). Only model, validation and task failures consume an
//   attempt; interruptions and pauses are refunded but separately capped
//   (max_lease_expiries, max_deferrals), so no task can retry forever.
// - Interrupted, released, paused and cancelled runs do not count against an
//   agent's daily run limit.

const CLAIM_LOCK_ID = 7_310_403;

export class LeaseLostError extends Error {
  constructor(taskId: string) {
    super(`Lease for task ${taskId} is no longer held — another attempt may own it.`);
  }
}

export interface NewTask {
  workflowRunId: string | null;
  applicationId?: string | null;
  modelOverride?: string | null;
  kind: TaskKind;
  agentKey: string | null;
  input: unknown;
  idempotencyKey: string;
  priority?: number;
  maxAttempts?: number;
  dependsOn?: string[];
}

/** Insert a task once; repeated calls with the same idempotency key are no-ops. */
export async function createTask(db: Queryable, task: NewTask): Promise<{ id: string; created: boolean }> {
  // Only an active department's work can be queued (see @ra/shared departments).
  assertTaskKindRunnable(task.kind);
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO tasks (workflow_run_id, kind, agent_key, input, idempotency_key, priority, max_attempts, application_id, model_override)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      task.workflowRunId,
      task.kind,
      task.agentKey,
      JSON.stringify(task.input),
      task.idempotencyKey,
      task.priority ?? 0,
      task.maxAttempts ?? 3,
      task.applicationId ?? null,
      task.modelOverride ?? null,
    ],
  );
  if (inserted.rows[0]) {
    for (const dep of task.dependsOn ?? []) {
      await db.query(`INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
        inserted.rows[0].id,
        dep,
      ]);
    }
    return { id: inserted.rows[0].id, created: true };
  }
  const existing = await db.query<{ id: string }>(`SELECT id FROM tasks WHERE idempotency_key = $1`, [task.idempotencyKey]);
  return { id: existing.rows[0]!.id, created: false };
}

export interface ClaimedRow {
  id: string;
  kind: TaskKind;
  agent_key: string | null;
  attempts: number;
  input: unknown;
  lease_token: string;
  lease_expires_at: Date;
  workflow_run_id: string | null;
  application_id: string | null;
  /** The model this attempt runs on: the task's override, else the agent's configured model. */
  model: string | null;
}

// Usage-limit scope for an agent's model, mirrored from @ra/shared modelFamily().
/** Execution statuses that are not a run of the agent: never count against its daily limit. */
export const NOT_COUNTED_STATUSES = `'released', 'usage_limited', 'auth_error', 'interrupted', 'cancelled'`;

const EFFECTIVE_MODEL = `COALESCE(t.model_override, a.model)`;
const FAMILY_SQL = `CASE
  WHEN ${EFFECTIVE_MODEL} ILIKE '%fable%' THEN 'fable'
  WHEN ${EFFECTIVE_MODEL} ILIKE '%opus%' THEN 'opus'
  WHEN ${EFFECTIVE_MODEL} ILIKE '%sonnet%' THEN 'sonnet'
  WHEN ${EFFECTIVE_MODEL} ILIKE '%haiku%' THEN 'haiku'
  ELSE lower(${EFFECTIVE_MODEL}) END`;

/**
 * Lease the highest-priority runnable task for this worker, honoring: task
 * kinds the worker supports, dependencies, the global concurrency cap,
 * per-agent concurrency and daily run limits, disabled agents, and active
 * usage/auth pauses. Returns null when nothing is runnable.
 */
export async function claimTask(
  db: Db,
  opts: {
    workerId: string;
    kinds: TaskKind[];
    leaseSeconds: number;
    globalMaxConcurrency: number;
    timezone: string;
    /** Unattended Fable can bill usage credits without asking; off unless Walid enables it. */
    allowFable?: boolean;
    /** Who runs it: the local Claude Code worker (default) or an external MCP client. */
    executorType?: "claude_code_worker" | "mcp_client";
    provider?: string | null;
  },
): Promise<ClaimedRow | null> {
  return withTransaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [CLAIM_LOCK_ID]);
    const leased = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM tasks WHERE status = 'leased'`);
    if (leased.rows[0]!.n >= opts.globalMaxConcurrency) return null;

    const { rows } = await client.query<ClaimedRow>(
      `WITH day AS (
         SELECT (date_trunc('day', now() AT TIME ZONE $4) AT TIME ZONE $4) AS start
       ),
       pick AS (
         SELECT t.id
           FROM tasks t
           LEFT JOIN agent_configs a ON a.agent_key = t.agent_key
          WHERE t.status IN ('queued', 'deferred')
            AND t.not_before <= now()
            AND t.attempts < t.max_attempts
            AND t.kind = ANY($2::text[])
            AND (t.agent_key IS NULL OR a.enabled)
            AND (t.agent_key IS NULL OR $5::boolean OR (${EFFECTIVE_MODEL} NOT ILIKE '%fable%' AND COALESCE(a.fallback_model, '') NOT ILIKE '%fable%'))
            AND NOT EXISTS (
              SELECT 1 FROM task_dependencies d JOIN tasks p ON p.id = d.depends_on_task_id
               WHERE d.task_id = t.id AND p.status NOT IN ('succeeded', 'failed', 'cancelled'))
            AND (t.agent_key IS NULL OR NOT EXISTS (
              SELECT 1 FROM usage_blocks b
               WHERE b.cleared_at IS NULL AND b.blocked_until > now()
                 AND b.scope IN ('all', 'auth', 'model:' || ${FAMILY_SQL})))
            AND (t.agent_key IS NULL OR (
              SELECT count(*) FROM tasks l WHERE l.status = 'leased' AND l.agent_key = t.agent_key) < a.max_concurrency)
            AND (t.agent_key IS NULL OR (
              SELECT count(*) FROM task_executions e, day
               WHERE e.agent_key = t.agent_key AND e.started_at >= day.start
                 AND e.status NOT IN (${NOT_COUNTED_STATUSES})) < a.daily_run_limit)
          ORDER BY t.priority DESC, t.created_at
          LIMIT 1
          FOR UPDATE OF t SKIP LOCKED
       )
       UPDATE tasks t
          SET status = 'leased',
              attempts = t.attempts + 1,
              lease_token = gen_random_uuid(),
              lease_worker_id = $1,
              lease_expires_at = now() + make_interval(secs => $3)
         FROM pick
        WHERE t.id = pick.id
       RETURNING t.id, t.kind, t.agent_key, t.attempts, t.input, t.lease_token, t.lease_expires_at, t.workflow_run_id,
                 t.application_id, t.model_override AS model`,
      [opts.workerId, opts.kinds, opts.leaseSeconds, opts.timezone, opts.allowFable ?? false],
    );
    const task = rows[0];
    if (!task) return null;

    const agent = task.agent_key
      ? (await client.query<{ model: string }>(`SELECT model FROM agent_configs WHERE agent_key = $1`, [task.agent_key])).rows[0]
      : undefined;
    task.model = task.agent_key ? (task.model ?? agent?.model ?? null) : null;
    const execution = await client.query<{ id: string }>(
      `INSERT INTO task_executions (task_id, attempt, sequence, worker_id, executor, agent_key, model_requested, status, executor_type, provider)
       VALUES ($1, $2, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM task_executions WHERE task_id = $1), $3, $4, $5, $6, 'running', $7, $8)
       RETURNING id`,
      [task.id, task.attempts, opts.workerId, task.agent_key ? "agent" : "deterministic", task.agent_key, task.model,
       opts.executorType ?? "claude_code_worker", opts.provider ?? null],
    );
    await client.query(`UPDATE tasks SET lease_execution_id = $2 WHERE id = $1`, [task.id, execution.rows[0]!.id]);
    await audit(client, {
      actorType: "worker",
      actorId: opts.workerId,
      action: "task.claimed",
      entityType: "task",
      entityId: task.id,
      details: { kind: task.kind, attempt: task.attempts, agent: task.agent_key, executor: opts.executorType ?? "claude_code_worker", provider: opts.provider ?? null },
    });
    return task;
  });
}

/** Lock the task row and confirm the caller still holds its lease. */
async function lockLeasedTask(client: DbClient, taskId: string, leaseToken: string) {
  const { rows } = await client.query<{ id: string; kind: TaskKind; attempts: number; max_attempts: number; agent_key: string | null; workflow_run_id: string | null; input: unknown; lease_execution_id: string | null; application_id: string | null; deferrals: number }>(
    `SELECT id, kind, attempts, max_attempts, agent_key, workflow_run_id, input, lease_execution_id, application_id, deferrals
       FROM tasks WHERE id = $1 AND status = 'leased' AND lease_token = $2 FOR UPDATE`,
    [taskId, leaseToken],
  );
  if (!rows[0]) throw new LeaseLostError(taskId);
  return rows[0];
}

export async function extendLease(db: Db, taskId: string, leaseToken: string, leaseSeconds: number): Promise<Date> {
  const { rows } = await db.query<{ lease_expires_at: Date }>(
    `UPDATE tasks SET lease_expires_at = now() + make_interval(secs => $3)
      WHERE id = $1 AND status = 'leased' AND lease_token = $2
      RETURNING lease_expires_at`,
    [taskId, leaseToken, leaseSeconds],
  );
  if (!rows[0]) throw new LeaseLostError(taskId);
  return rows[0].lease_expires_at;
}

async function finishExecution(
  client: DbClient,
  executionId: string | null,
  status: string,
  execution: ExecutionReport,
  errorMessage: string | null,
  failureClass: FailureClass | null = null,
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `UPDATE task_executions
        SET status = $2, finished_at = $3, duration_ms = $4, models_used = $5, auth_source = $6,
            session_id = $7, num_turns = $8, input_tokens = $9, output_tokens = $10,
            cache_read_tokens = $11, cache_creation_tokens = $12, notional_cost_usd = $13,
            exit_code = $14, result_excerpt = $15, error_message = $16, failure_class = $17
      WHERE id = $1
      RETURNING id`,
    [
      executionId,
      status,
      execution.finishedAt,
      execution.durationMs,
      execution.modelsUsed,
      execution.authSource,
      execution.sessionId,
      execution.numTurns,
      execution.inputTokens,
      execution.outputTokens,
      execution.cacheReadTokens,
      execution.cacheCreationTokens,
      execution.notionalCostUsd,
      execution.exitCode,
      execution.resultExcerpt?.slice(0, 4000) ?? null,
      errorMessage,
      failureClass,
    ],
  );
  if (!rows[0]) throw new Error(`execution row for this lease is missing`);
  return rows[0].id;
}

export interface CompletionContext {
  client: DbClient;
  task: { id: string; kind: TaskKind; agent_key: string | null; workflow_run_id: string | null; application_id: string | null; input: unknown };
  executionId: string;
}

/**
 * Complete a leased task. `apply` writes the task's results using the same
 * transaction; if it throws, nothing is committed and the lease stays held.
 */
export async function completeTask(
  db: Db,
  args: {
    taskId: string;
    leaseToken: string;
    execution: ExecutionReport;
    output: unknown;
    /** Writes the results; may return a compact summary to store instead of the raw output. */
    apply: (ctx: CompletionContext) => Promise<unknown>;
  },
): Promise<void> {
  await withTransaction(db, async (client) => {
    const task = await lockLeasedTask(client, args.taskId, args.leaseToken);
    const executionId = await finishExecution(client, task.lease_execution_id, "succeeded", args.execution, null);
    const summary = await args.apply({ client, task, executionId });
    // A run of this kind got through: an open "interrupted" notice for it is stale.
    await client.query(
      `UPDATE human_actions SET status = 'resolved', resolved_at = now(),
              resolution_note = 'A later run of this kind succeeded.'
        WHERE status = 'open' AND dedupe_key = $1`,
      [`interrupted:${task.kind}`],
    );
    await client.query(
      `UPDATE tasks SET status = 'succeeded', output = $2, lease_token = NULL, lease_expires_at = NULL,
              lease_worker_id = NULL, lease_execution_id = NULL, finished_at = now(), last_error = NULL, last_error_kind = NULL,
              last_failure_class = NULL
        WHERE id = $1`,
      [task.id, JSON.stringify(summary ?? args.output ?? null)],
    );
    await client.query(`UPDATE workflow_runs SET last_progress_at = now() WHERE id = $1`, [task.workflow_run_id]);
    await audit(client, { actorType: "worker", action: "task.succeeded", entityType: "task", entityId: task.id, details: { kind: task.kind, attempt: task.attempts } });
  });
}

const EXECUTION_STATUS: Record<FailRequest["failureKind"], string> = {
  failed: "failed",
  timed_out: "timed_out",
  invalid_output: "invalid_output",
  usage_limited: "usage_limited",
  auth_error: "auth_error",
};

const FAILURE_CLASS_LABEL: Record<FailureClass, string> = {
  infrastructure: "interrupted",
  subscription: "usage or sign-in",
  model: "model error",
  validation: "output rejected",
  task: "task error",
};

export interface FailOutcome {
  status: "queued" | "deferred" | "failed";
  notBefore: Date | null;
}

/**
 * Record a failed attempt and decide what happens next:
 * - usage_limited: defer until the reported reset, attempt refunded, pause the
 *   model family (or everything) so other tasks don't hit the same wall.
 * - auth_error: defer, attempt refunded, pause all agent work, ask the human.
 * - anything else: retry with exponential backoff until max_attempts, then
 *   fail permanently and open a human action.
 */
export async function failTask(db: Db, args: { taskId: string } & FailRequest): Promise<FailOutcome> {
  return withTransaction(db, async (client) => {
    const task = await lockLeasedTask(client, args.taskId, args.leaseToken);
    const failureClass: FailureClass =
      args.failureKind === "usage_limited" || args.failureKind === "auth_error"
        ? "subscription" // never let a reporter turn a pause into something else
        : (args.failureClass ?? classifyFailure(args.failureKind, args.execution.executor, args.message));
    await finishExecution(client, task.lease_execution_id, EXECUTION_STATUS[args.failureKind], args.execution, args.message.slice(0, 4000), failureClass);
    const maxDeferrals = Number(
      (await client.query<{ n: number }>(`SELECT COALESCE((SELECT (value)::int FROM system_settings WHERE key = 'max_deferrals'), 12) AS n`)).rows[0]!.n,
    );

    let outcome: FailOutcome;
    if ((args.failureKind === "usage_limited" || args.failureKind === "auth_error") && task.deferrals + 1 >= maxDeferrals) {
      // Bounded: a task that keeps hitting the wall stops and asks the human.
      await client.query(
        `UPDATE tasks SET status = 'failed', deferrals = deferrals + 1, lease_token = NULL, lease_expires_at = NULL, lease_worker_id = NULL,
                lease_execution_id = NULL, last_error = $2, last_error_kind = $3, last_failure_class = 'subscription', finished_at = now()
          WHERE id = $1`,
        [task.id, args.message.slice(0, 2000), args.failureKind],
      );
      await openHumanAction(client, {
        kind: "task_failed",
        title: `${task.kind.replace(/_/g, " ")} stopped after ${task.deferrals + 1} usage or sign-in pauses`,
        detail: `Each attempt hit a Claude usage limit or authentication problem. It will not retry again on its own. Last message: ${args.message.slice(0, 500)}`,
        priority: "normal",
        dedupeKey: `task_failed:${task.id}`,
        taskId: task.id,
        workflowRunId: task.workflow_run_id,
      });
      outcome = { status: "failed", notBefore: null };
    } else if (args.failureKind === "usage_limited" || args.failureKind === "auth_error") {
      const fallbackMinutes = args.failureKind === "auth_error" ? 15 : 60;
      const parsed = args.retryAt ? new Date(args.retryAt) : null;
      const notBefore =
        parsed && !Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now()
          ? parsed
          : new Date(Date.now() + fallbackMinutes * 60_000);
      const scope = args.failureKind === "auth_error" ? "auth" : (args.limitScope ?? "all");
      await client.query(
        `INSERT INTO usage_blocks (scope, message, blocked_until, task_id) VALUES ($1, $2, $3, $4)`,
        [scope, args.message.slice(0, 1000), notBefore, task.id],
      );
      await client.query(
        `UPDATE tasks SET status = 'deferred', attempts = attempts - 1, deferrals = deferrals + 1, not_before = $2,
                lease_token = NULL, lease_expires_at = NULL, lease_worker_id = NULL, lease_execution_id = NULL,
                last_error = $3, last_error_kind = $4, last_failure_class = 'subscription'
          WHERE id = $1`,
        [task.id, notBefore, args.message.slice(0, 2000), args.failureKind],
      );
      await openHumanAction(client, {
        kind: args.failureKind === "auth_error" ? "auth_required" : "usage_limit",
        title: args.failureKind === "auth_error" ? "Claude CLI on the Mac needs authentication" : `Claude usage limit reached (${scope})`,
        detail:
          args.failureKind === "auth_error"
            ? `Agent tasks are paused until the worker can authenticate. Last error: ${args.message.slice(0, 500)}`
            : `Agent tasks in scope "${scope}" are paused until ${notBefore.toISOString()}. Task state is preserved and will resume automatically. Message: ${args.message.slice(0, 300)}`,
        priority: "high",
        dedupeKey: `${args.failureKind}:${scope}`,
        taskId: task.id,
      });
      outcome = { status: "deferred", notBefore };
    } else if (task.attempts < task.max_attempts) {
      const backoffSeconds = Math.min(60 * 2 ** (task.attempts - 1), 1800);
      const notBefore = new Date(Date.now() + backoffSeconds * 1000);
      await client.query(
        `UPDATE tasks SET status = 'queued', not_before = $2, lease_token = NULL, lease_expires_at = NULL,
                lease_worker_id = NULL, lease_execution_id = NULL, last_error = $3, last_error_kind = $4, last_failure_class = $5
          WHERE id = $1`,
        [task.id, notBefore, args.message.slice(0, 2000), args.failureKind, failureClass],
      );
      outcome = { status: "queued", notBefore };
    } else {
      await client.query(
        `UPDATE tasks SET status = 'failed', lease_token = NULL, lease_expires_at = NULL, lease_worker_id = NULL, lease_execution_id = NULL,
                last_error = $2, last_error_kind = $3, last_failure_class = $4, finished_at = now()
          WHERE id = $1`,
        [task.id, args.message.slice(0, 2000), args.failureKind, failureClass],
      );
      await openHumanAction(client, {
        kind: "task_failed",
        title: `${task.kind.replace(/_/g, " ")} failed after ${task.attempts} attempts (${FAILURE_CLASS_LABEL[failureClass]})`,
        detail: args.message.slice(0, 1000),
        priority: "normal",
        dedupeKey: `task_failed:${task.id}`,
        taskId: task.id,
        workflowRunId: task.workflow_run_id,
      });
      outcome = { status: "failed", notBefore: null };
    }
    await client.query(`UPDATE workflow_runs SET last_progress_at = now() WHERE id = $1`, [task.workflow_run_id]);
    await audit(client, {
      actorType: "worker",
      action: `task.${args.failureKind}`,
      entityType: "task",
      entityId: task.id,
      details: { attempt: task.attempts, outcome: outcome.status, failureClass, message: args.message.slice(0, 300) },
    });
    return outcome;
  });
}

/** Graceful shutdown: hand the task back without consuming the attempt. */
export async function releaseTask(db: Db, taskId: string, leaseToken: string): Promise<void> {
  await withTransaction(db, async (client) => {
    const task = await lockLeasedTask(client, taskId, leaseToken);
    await client.query(
      `UPDATE task_executions SET status = 'released', finished_at = now(), error_message = 'released by worker shutdown',
              failure_class = 'infrastructure'
        WHERE id = $1`,
      [task.lease_execution_id],
    );
    await client.query(
      `UPDATE tasks SET status = 'queued', attempts = attempts - 1, lease_token = NULL, lease_expires_at = NULL,
              lease_worker_id = NULL, lease_execution_id = NULL, not_before = now()
        WHERE id = $1`,
      [task.id],
    );
    await audit(client, { actorType: "worker", action: "task.released", entityType: "task", entityId: task.id });
  });
}

async function recoverLeases(db: Db, where: string, params: unknown[], reason: string, actor: string): Promise<number> {
  return withTransaction(db, async (client) => {
    const reasonParam = `$${params.length + 1}`;
    const { rows } = await client.query<{ id: string; attempts: number; max_attempts: number; kind: string; workflow_run_id: string | null; application_id: string | null; status: string; execution_id: string | null }>(
      `WITH lost AS (
         SELECT id, lease_execution_id FROM tasks WHERE status = 'leased' AND ${where} FOR UPDATE
       )
       , cap AS (SELECT COALESCE((SELECT (value)::int FROM system_settings WHERE key = 'max_lease_expiries'), 5) AS n)
       UPDATE tasks t
          SET status = CASE WHEN t.kind = 'browser_submission' OR t.lease_expiries + 1 >= cap.n THEN 'failed' ELSE 'queued' END,
              finished_at = CASE WHEN t.kind = 'browser_submission' OR t.lease_expiries + 1 >= cap.n THEN now() ELSE NULL END,
              -- A lost lease (sleep, crash, restart) is not a failed attempt.
              attempts = CASE WHEN t.kind = 'browser_submission' THEN t.attempts ELSE GREATEST(t.attempts - 1, 0) END,
              lease_expiries = t.lease_expiries + 1,
              lease_token = NULL, lease_expires_at = NULL, lease_worker_id = NULL, lease_execution_id = NULL,
              -- Back off 0, 1, 3, 7, 15, then 30 minutes so a sleeping host is not hammered.
              not_before = now() + make_interval(mins => LEAST(power(2, t.lease_expiries)::int - 1, 30)),
              last_error = ${reasonParam}, last_error_kind = 'lease_expired', last_failure_class = 'infrastructure'
         FROM lost, cap
        WHERE t.id = lost.id
        RETURNING t.id, t.attempts, t.max_attempts, t.kind, t.workflow_run_id, t.application_id, t.status, lost.lease_execution_id AS execution_id`,
      [...params, reason],
    );
    for (const task of rows) {
      await client.query(
        `UPDATE task_executions SET status = 'interrupted', failure_class = 'infrastructure', finished_at = now(), error_message = $2
          WHERE id = $1 AND status = 'running'`,
        [task.execution_id, reason],
      );
      if (task.kind === "browser_submission" && task.application_id) {
        // Never retried: whether Submit was clicked is unknown. Reconcile instead.
        const app = await client.query<{ status: string }>(`SELECT status FROM applications WHERE id = $1 FOR UPDATE`, [task.application_id]);
        if (app.rows[0]?.status === "submitting") {
          await client.query(`UPDATE applications SET status = 'submission_unverified', submitted_at = COALESCE(submitted_at, now()), submitted_via = COALESCE(submitted_via, 'browser_assisted') WHERE id = $1`, [task.application_id]);
          await client.query(
            `INSERT INTO application_events (application_id, event_type, from_status, to_status, actor, details) VALUES ($1, 'submission_interrupted', 'submitting', 'submission_unverified', 'system', $2)`,
            [task.application_id, JSON.stringify({ reason })],
          );
        }
        await openHumanAction(client, {
          kind: "submission_verification",
          title: "A submission was interrupted: check whether it went through",
          detail: "The worker stopped while submitting. It will not retry, because the application may already have been received. Check the employer's confirmation email or portal, then record the result.",
          priority: "high",
          dedupeKey: `submission_interrupted:${task.id}`,
          taskId: task.id,
          applicationId: task.application_id,
          requiredAction: "Look for a confirmation email or the employer's application history, then record the submission (with evidence) or mark it not submitted.",
        });
        continue;
      }
      if (task.status === "failed") {
        // One notice per task kind, not per task: sleep interrupts many at once.
        // It resolves itself when a later run of the same kind succeeds.
        await openHumanAction(client, {
          kind: "system_health",
          title: `${task.kind.replace(/_/g, " ")} keeps being interrupted`,
          detail: "The worker was cut off mid-task on every try (usually the Mac sleeping or restarting), so this task stopped retrying. It is not a model or data problem. Keep the Mac awake on power; the next scheduled run will redo the work. Worker log: ~/Library/Logs/recruitment-agency/worker.log.",
          dedupeKey: `interrupted:${task.kind}`,
          taskId: task.id,
          workflowRunId: task.workflow_run_id,
        });
      }
      await audit(client, {
        actorType: actor === "system" ? "system" : "worker",
        actorId: actor === "system" ? null : actor,
        action: "task.lease_recovered",
        entityType: "task",
        entityId: task.id,
        details: { attempt: task.attempts, requeued: task.status === "queued", failureClass: "infrastructure", reason },
      });
    }
    return rows.length;
  });
}

/**
 * Requeue tasks whose lease expired (worker crashed, Mac slept or rebooted).
 * The attempt is refunded; max_lease_expiries caps how often this can happen.
 */
export function recoverExpiredLeases(db: Db): Promise<number> {
  return recoverLeases(db, "lease_expires_at < now()", [], "Lease expired: the worker stopped responding mid-task (crash, sleep or restart).", "system");
}

/**
 * A restarted worker hands back whatever its previous process still held,
 * so recovery after a crash or reboot is immediate instead of waiting for the
 * lease to expire. Same accounting as an expired lease.
 */
export function recoverWorkerLeases(db: Db, workerId: string): Promise<number> {
  return recoverLeases(db, "lease_worker_id = $1", [workerId], "Worker restarted while holding this task.", workerId);
}

/** Lift usage/auth pauses whose reset time has passed. */
export async function clearExpiredUsageBlocks(db: Queryable): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE usage_blocks SET cleared_at = now() WHERE cleared_at IS NULL AND blocked_until <= now()`,
  );
  if (rowCount) {
    await db.query(
      `UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = 'Pause expired; work resumed automatically.'
        WHERE status = 'open' AND kind = 'usage_limit'
          AND NOT EXISTS (SELECT 1 FROM usage_blocks b WHERE b.cleared_at IS NULL AND b.blocked_until > now() AND b.scope <> 'auth')`,
    );
  }
  return rowCount ?? 0;
}
