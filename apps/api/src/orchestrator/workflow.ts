import { RECRUITER_FOR_CATEGORY } from "@ra/agents";
import { audit, createTask, getSettings, openHumanAction, withTransaction, type Db, type DbClient } from "@ra/database";
import type { WorkflowStage } from "@ra/shared";
import { loadPrescreenConfig } from "./context.js";

// The Chief of Staff's deterministic half. A daily_discovery run moves through
// fixed stages; each stage fans out only when the previous one is terminal,
// with every fan-out capped by settings and keyed for idempotency. Agents
// never create tasks — only this code does — so no agent can spawn work or loop.

const MAX_TASKS_PER_RUN = 120;
const EVALUATION_AGENT = "eligibility_auditor";
const REPORT_AGENT = "chief_of_staff";

export interface StartResult {
  started: boolean;
  workflowRunId: string | null;
  reason?: string;
}

export async function startWorkflowRun(
  db: Db,
  opts: { trigger: "schedule" | "manual"; idempotencyKey: string; scheduleId?: string | null; scheduledFor?: Date | null },
): Promise<StartResult> {
  return withTransaction(db, async (client) => {
    const existing = await client.query<{ id: string }>(`SELECT id FROM workflow_runs WHERE idempotency_key = $1`, [opts.idempotencyKey]);
    if (existing.rows[0]) return { started: false, workflowRunId: existing.rows[0].id, reason: "already started" };
    const running = await client.query<{ id: string }>(
      `SELECT id FROM workflow_runs WHERE workflow_kind = 'daily_discovery' AND status = 'running' FOR UPDATE`,
    );
    if (running.rows[0]) {
      await audit(client, { actorType: "system", action: "workflow.skipped", details: { reason: "a run is already in progress", key: opts.idempotencyKey } });
      return { started: false, workflowRunId: running.rows[0].id, reason: "a discovery run is already in progress" };
    }

    const settings = await getSettings(client);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO workflow_runs (workflow_kind, trigger, schedule_id, scheduled_for, idempotency_key, max_tasks)
       VALUES ('daily_discovery', $1, $2, $3, $4, $5) RETURNING id`,
      [opts.trigger, opts.scheduleId ?? null, opts.scheduledFor ?? null, opts.idempotencyKey, MAX_TASKS_PER_RUN],
    );
    const runId = rows[0]!.id;

    const sources = await client.query<{ id: string; adapter: string; board_token: string; display_name: string }>(
      `SELECT id, adapter, board_token, display_name FROM discovery_sources WHERE enabled ORDER BY display_name`,
    );
    const prescreen = await loadPrescreenConfig(client, settings.freshness_days);
    const chunk = settings.sources_per_fetch_task;
    for (let i = 0; i < sources.rows.length; i += chunk) {
      const batch = sources.rows.slice(i, i + chunk);
      await createTask(client, {
        workflowRunId: runId,
        kind: "discovery_fetch",
        agentKey: null,
        priority: 100,
        idempotencyKey: `${runId}:discovery:${i / chunk}`,
        input: {
          sources: batch.map((s) => ({ sourceId: s.id, adapter: s.adapter, boardToken: s.board_token, displayName: s.display_name })),
          prescreen,
        },
      });
    }
    await audit(client, {
      actorType: "system",
      action: "workflow.started",
      entityType: "workflow_run",
      entityId: runId,
      details: { trigger: opts.trigger, sources: sources.rows.length },
    });
    return { started: true, workflowRunId: runId };
  });
}

interface RunRow {
  id: string;
  stage: WorkflowStage;
  max_tasks: number;
  created_at: Date;
  summary: Record<string, unknown> | null;
}

async function stageTasks(client: DbClient, runId: string, kind: string) {
  const { rows } = await client.query<{ id: string; status: string }>(
    `SELECT id, status FROM tasks WHERE workflow_run_id = $1 AND kind = $2`,
    [runId, kind],
  );
  return rows;
}

const STAGE_KIND: Record<Exclude<WorkflowStage, "done">, string> = {
  discovery: "discovery_fetch",
  triage: "recruiter_triage",
  evaluation: "eligibility_evaluation",
  report: "daily_report",
};

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** An agent can take work only when enabled with a non-zero daily budget. */
async function agentEnabled(client: DbClient, key: string): Promise<boolean> {
  const { rows } = await client.query<{ enabled: boolean; daily_run_limit: number }>(
    `SELECT enabled, daily_run_limit FROM agent_configs WHERE agent_key = $1`,
    [key],
  );
  return Boolean(rows[0]?.enabled && rows[0].daily_run_limit > 0);
}

/**
 * Advance one run as far as it can go right now. Safe to call repeatedly and
 * concurrently: the run row is locked and every task has an idempotency key.
 */
export async function advanceWorkflow(db: Db, runId: string): Promise<void> {
  await withTransaction(db, async (client) => {
    const { rows } = await client.query<RunRow>(
      `SELECT id, stage, max_tasks, created_at, summary FROM workflow_runs WHERE id = $1 AND status = 'running' FOR UPDATE`,
      [runId],
    );
    const run = rows[0];
    if (!run) return;
    const settings = await getSettings(client);
    const notes: string[] = Array.isArray(run.summary?.notes) ? (run.summary!.notes as string[]) : [];
    let stage = run.stage;

    // Waiting tasks whose agent was disabled (or given a zero budget) after
    // they were created can never be claimed; cancel them so the run moves on.
    const orphaned = await client.query<{ agent_key: string }>(
      `UPDATE tasks t SET status = 'cancelled', finished_at = now(),
              last_error = 'Cancelled: its agent was disabled or given a zero daily budget'
         FROM agent_configs a
        WHERE t.workflow_run_id = $1 AND t.agent_key = a.agent_key
          AND t.status IN ('queued', 'deferred') AND (NOT a.enabled OR a.daily_run_limit = 0)
       RETURNING t.agent_key`,
      [run.id],
    );
    if (orphaned.rows.length) notes.push(`Cancelled ${orphaned.rows.length} task(s) whose agent can no longer run.`);

    for (let guard = 0; guard < 5 && stage !== "done"; guard++) {
      const current = await stageTasks(client, run.id, STAGE_KIND[stage]);
      if (current.some((t) => !["succeeded", "failed", "cancelled"].includes(t.status))) break;
      const total = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM tasks WHERE workflow_run_id = $1`, [run.id])).rows[0]!.n;
      const budget = run.max_tasks - total;
      const finishedIds = current.map((t) => t.id);

      if (stage === "discovery") {
        const jobs = await client.query<{ id: string; category_key: string; prescreen_score: number }>(
          `SELECT id, category_key, prescreen_score FROM jobs
            WHERE pipeline_status = 'awaiting_triage' AND is_active AND category_key IS NOT NULL
            ORDER BY prescreen_score DESC, first_seen_at DESC
            LIMIT $1`,
          [settings.max_triage_jobs_per_run],
        );
        let created = 0;
        const byCategory = new Map<string, typeof jobs.rows>();
        for (const job of jobs.rows) byCategory.set(job.category_key, [...(byCategory.get(job.category_key) ?? []), job]);
        for (const [category, list] of byCategory) {
          const agentKey = RECRUITER_FOR_CATEGORY[category];
          if (!agentKey || !(await agentEnabled(client, agentKey))) {
            notes.push(`Triage skipped for ${category}: recruiter agent disabled.`);
            continue;
          }
          for (const [i, batch] of chunked(list, settings.triage_batch_size).entries()) {
            if (created >= budget) {
              notes.push("Task budget reached; remaining jobs wait for the next run.");
              break;
            }
            await createTask(client, {
              workflowRunId: run.id,
              kind: "recruiter_triage",
              agentKey,
              priority: Math.max(...batch.map((j) => j.prescreen_score)),
              idempotencyKey: `${run.id}:triage:${category}:${i}`,
              input: { categoryKey: category, jobIds: batch.map((j) => j.id) },
              dependsOn: finishedIds,
            });
            created += 1;
          }
        }
        notes.push(`Triage: ${jobs.rows.length} job(s) sent to recruiters in ${created} batch(es).`);
        stage = "triage";
      } else if (stage === "triage") {
        let created = 0;
        if (await agentEnabled(client, EVALUATION_AGENT)) {
          const jobs = await client.query<{ id: string; category_key: string; prescreen_score: number }>(
            `SELECT id, category_key, prescreen_score FROM jobs
              WHERE pipeline_status = 'awaiting_evaluation' AND is_active AND category_key IS NOT NULL
              ORDER BY prescreen_score DESC, first_seen_at DESC
              LIMIT $1`,
            [settings.max_evaluations_per_run],
          );
          const byCategory = new Map<string, typeof jobs.rows>();
          for (const job of jobs.rows) byCategory.set(job.category_key, [...(byCategory.get(job.category_key) ?? []), job]);
          for (const [category, list] of byCategory) {
            for (const [i, batch] of chunked(list, settings.evaluation_batch_size).entries()) {
              if (created >= budget) break;
              await createTask(client, {
                workflowRunId: run.id,
                kind: "eligibility_evaluation",
                agentKey: EVALUATION_AGENT,
                priority: Math.max(...batch.map((j) => j.prescreen_score)),
                idempotencyKey: `${run.id}:evaluation:${category}:${i}`,
                input: { categoryKey: category, jobIds: batch.map((j) => j.id) },
                dependsOn: finishedIds,
              });
              created += 1;
            }
          }
          notes.push(`Evaluation: ${jobs.rows.length} job(s) sent to the eligibility auditor in ${created} batch(es).`);
        } else {
          notes.push("Evaluation skipped: eligibility auditor disabled.");
        }
        stage = "evaluation";
      } else if (stage === "evaluation") {
        if (await agentEnabled(client, REPORT_AGENT)) {
          await createTask(client, {
            workflowRunId: run.id,
            kind: "daily_report",
            agentKey: REPORT_AGENT,
            priority: 10,
            idempotencyKey: `${run.id}:report`,
            input: { workflowRunId: run.id },
            dependsOn: finishedIds,
          });
        } else {
          notes.push("Daily report skipped: Chief of Staff disabled.");
        }
        stage = "report";
      } else if (stage === "report") {
        const counts = await client.query<{ status: string; n: number }>(
          `SELECT status, count(*)::int AS n FROM tasks WHERE workflow_run_id = $1 GROUP BY status`,
          [run.id],
        );
        const failed = counts.rows.find((c) => c.status === "failed")?.n ?? 0;
        await client.query(
          `UPDATE workflow_runs SET status = $2, stage = 'done', finished_at = now(), summary = $3 WHERE id = $1`,
          [run.id, failed > 0 ? "partially_failed" : "succeeded", JSON.stringify({ notes, taskCounts: Object.fromEntries(counts.rows.map((c) => [c.status, c.n])) })],
        );
        await audit(client, { actorType: "system", action: "workflow.finished", entityType: "workflow_run", entityId: run.id, details: { failedTasks: failed } });
        return;
      }
      await client.query(`UPDATE workflow_runs SET stage = $2, last_progress_at = now(), summary = $3 WHERE id = $1`, [
        run.id,
        stage,
        JSON.stringify({ notes }),
      ]);
    }
  });
}

export async function advanceAllWorkflows(db: Db): Promise<void> {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM workflow_runs WHERE status = 'running'`);
  for (const run of rows) await advanceWorkflow(db, run.id);
}

/** Fail runs that made no progress for workflow_stall_hours and cancel their open tasks. */
export async function failStalledWorkflows(db: Db): Promise<number> {
  const settings = await getSettings(db);
  return withTransaction(db, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE workflow_runs SET status = 'failed', finished_at = now(),
              error = 'No progress for ' || $1 || ' hours (worker offline or tasks paused); remaining tasks cancelled.'
        WHERE status = 'running' AND last_progress_at < now() - make_interval(hours => $1)
        RETURNING id`,
      [settings.workflow_stall_hours],
    );
    for (const run of rows) {
      await client.query(
        `UPDATE task_executions SET status = 'failed', finished_at = now(), error_message = 'Cancelled: workflow stalled'
          WHERE status = 'running'
            AND id IN (SELECT lease_execution_id FROM tasks WHERE workflow_run_id = $1 AND status = 'leased')`,
        [run.id],
      );
      await client.query(
        `UPDATE tasks SET status = 'cancelled', finished_at = now(), lease_token = NULL, lease_expires_at = NULL, lease_worker_id = NULL,
                lease_execution_id = NULL, last_error = 'Cancelled: workflow stalled'
          WHERE workflow_run_id = $1 AND status IN ('queued', 'deferred', 'leased')`,
        [run.id],
      );
      await openHumanAction(client, {
        kind: "task_failed",
        title: "A discovery run stalled and was stopped",
        detail: `Run ${run.id} made no progress for ${settings.workflow_stall_hours} hours. Check that the Mac worker is online (System page) and that Claude is authenticated.`,
        priority: "high",
        dedupeKey: `stalled:${run.id}`,
        workflowRunId: run.id,
      });
      await audit(client, { actorType: "system", action: "workflow.stalled", entityType: "workflow_run", entityId: run.id });
    }
    return rows.length;
  });
}
