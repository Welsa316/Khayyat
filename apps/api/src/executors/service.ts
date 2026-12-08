import { completeTask, failTask, type ClaimedRow, type Db, type FailOutcome } from "@ra/database";
import type { ExecutionReport, FailRequest, TaskKind } from "@ra/shared";
import { applyTaskResult, OutputRejectedError, validateTaskOutput } from "../orchestrator/apply-results.js";
import { hydrateTaskInput } from "../orchestrator/hydrate.js";

// One claim, complete and fail path for every executor. The Mac worker's HTTP
// routes and the MCP tools both call these, so an external agent's result is
// checked by exactly the same schema, QA and policy code as a local one.

export function emptyExecution(executor: "agent" | "deterministic", extra: Partial<ExecutionReport> = {}): ExecutionReport {
  const now = new Date().toISOString();
  return {
    executor, modelRequested: null, modelsUsed: [], authSource: null, sessionId: null, startedAt: now, finishedAt: now,
    durationMs: 0, numTurns: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheCreationTokens: null,
    notionalCostUsd: null, exitCode: null, resultExcerpt: null, ...extra,
  };
}

/**
 * Hydrate a freshly claimed task's input. If it cannot be prepared the
 * attempt is failed (class "task") and null is returned.
 */
export async function prepareClaimedInput(db: Db, task: ClaimedRow, timezone: string): Promise<unknown | null> {
  try {
    const input = await hydrateTaskInput(db, task.kind, task.input, timezone);
    if (task.kind === "weekly_review") {
      await db.query(`UPDATE tasks SET input = input || jsonb_build_object('snapshot', $2::jsonb) WHERE id = $1`, [task.id, JSON.stringify(input)]);
    }
    if (task.kind === "daily_report") {
      const snapshot = input as { reportDate: string; metrics: Record<string, number> };
      await db.query(`UPDATE tasks SET input = input || jsonb_build_object('reportSnapshot', $2::jsonb) WHERE id = $1`, [
        task.id,
        JSON.stringify({ reportDate: snapshot.reportDate, metrics: snapshot.metrics }),
      ]);
    }
    return input;
  } catch (err) {
    await failTask(db, {
      taskId: task.id, leaseToken: task.lease_token, execution: emptyExecution(task.agent_key ? "agent" : "deterministic"),
      failureKind: "failed", failureClass: "task", message: `Could not prepare task input: ${(err as Error).message}`, retryAt: null, limitScope: null,
    });
    return null;
  }
}

export type CompleteResult =
  | { ok: true; workflowRunId: string | null }
  | { ok: false; error: string; outcome: FailOutcome; workflowRunId: string | null };

/**
 * Validate and apply a result. Rejected output fails the attempt as a
 * validation failure; a lost lease throws LeaseLostError.
 */
export async function completeWithOutput(
  db: Db,
  args: { taskId: string; leaseToken: string; execution: ExecutionReport; output: unknown },
): Promise<CompleteResult | null> {
  const row = (await db.query<{ kind: TaskKind; workflow_run_id: string | null; agent_key: string | null }>(
    `SELECT kind, workflow_run_id, agent_key FROM tasks WHERE id = $1`, [args.taskId],
  )).rows[0];
  if (!row) return null;
  try {
    const output = validateTaskOutput(row.kind, args.output);
    await completeTask(db, {
      taskId: args.taskId, leaseToken: args.leaseToken, execution: args.execution, output,
      apply: (ctx) => applyTaskResult(ctx, output),
    });
    if (row.agent_key && args.execution.authSource === "none") {
      // A successful Claude CLI run proves Claude authentication works again.
      await db.query(
        `UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = 'An agent run succeeded; authentication works.'
          WHERE status = 'open' AND kind = 'auth_required'`,
      );
    }
    return { ok: true, workflowRunId: row.workflow_run_id };
  } catch (err) {
    if (err instanceof OutputRejectedError) {
      const outcome = await failTask(db, {
        taskId: args.taskId, leaseToken: args.leaseToken, execution: args.execution, failureKind: "invalid_output",
        message: err.message, retryAt: null, limitScope: null,
      });
      return { ok: false, error: err.message, outcome, workflowRunId: row.workflow_run_id };
    }
    throw err;
  }
}

export async function failWithReport(db: Db, taskId: string, body: FailRequest): Promise<FailOutcome> {
  return failTask(db, { taskId, ...body });
}
