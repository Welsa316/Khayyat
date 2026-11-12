import { audit, type Db } from "@ra/database";
import { Cron } from "croner";
import type { WorkflowKind } from "@ra/shared";
import { createTask } from "@ra/database";
import { notify } from "./autonomy.js";
import { reconcilePipeline } from "./pipeline.js";
import { startWorkflowRun } from "./workflow.js";

export function nextRunAt(cronExpression: string, timezone: string, from = new Date()): Date | null {
  return new Cron(cronExpression, { timezone, paused: true }).nextRun(from);
}

export function validateCron(cronExpression: string, timezone: string): string | null {
  try {
    const next = nextRunAt(cronExpression, timezone);
    return next ? null : "Expression never fires.";
  } catch (err) {
    return (err as Error).message;
  }
}

/**
 * Fire schedules whose next occurrence has passed. After downtime only the
 * most recent missed occurrence fires (no burst of catch-up runs); the
 * idempotency key makes a double-fire across ticks or replicas impossible.
 */
export async function fireDueSchedules(db: Db, now = new Date()): Promise<number> {
  const { rows } = await db.query<{ id: string; key: string; workflow_kind: string; cron_expression: string; timezone: string; last_fired_for: Date | null; created_at: Date }>(
    `SELECT id, key, workflow_kind, cron_expression, timezone, last_fired_for, created_at FROM schedules WHERE enabled`,
  );
  let fired = 0;
  for (const schedule of rows) {
    const cron = new Cron(schedule.cron_expression, { timezone: schedule.timezone, paused: true });
    let due: Date | null = null;
    let cursor = cron.nextRun(schedule.last_fired_for ?? schedule.created_at);
    for (let i = 0; cursor && cursor <= now && i < 1000; i++) {
      due = cursor;
      cursor = cron.nextRun(cursor);
    }
    if (!due) continue;
    // Claim this occurrence first, so a crash or a second replica cannot fire it twice.
    // Monotonic: an occurrence is claimed once, by whichever tick gets here first
    // (compared in SQL, never through a JavaScript Date round-trip).
    const claimed = await db.query(
      `UPDATE schedules SET last_fired_for = $2 WHERE id = $1 AND (last_fired_for IS NULL OR last_fired_for < $2) RETURNING id`,
      [schedule.id, due],
    );
    if (!claimed.rows[0]) continue;
    if (schedule.workflow_kind === "email_sync") {
      const connected = (await db.query<{ connected: boolean; last_synced_at: Date | null }>(`SELECT connected, last_synced_at FROM email_sync_state WHERE id = 1`)).rows[0];
      // Until Gmail is connected, try at most once a day so the dashboard shows the state.
      if (connected?.connected || !connected?.last_synced_at || connected.last_synced_at < new Date(Date.now() - 20 * 3600_000)) {
        await createTask(db, { workflowRunId: null, kind: "email_sync", agentKey: null, input: {}, idempotencyKey: `email_sync:${due.toISOString()}`, priority: 85 });
      }
      fired += 1;
      continue;
    }
    if (schedule.workflow_kind === "pipeline_reconciliation") {
      const result = await reconcilePipeline(db);
      await audit(db, { actorType: "system", action: "schedule.reconciled", entityType: "schedule", entityId: schedule.id, details: { ...result } });
      fired += 1;
      continue;
    }
    const lateMinutes = Math.round((now.getTime() - due.getTime()) / 60_000);
    if (schedule.workflow_kind === "daily_discovery" && lateMinutes > 60) {
      // The Mac (or the API) was down at the scheduled time: say so once.
      await notify(db, {
        kind: "system",
        priority: "high",
        title: "The morning run started late",
        body: `Scheduled for ${due.toISOString()}, started ${lateMinutes} minutes late. Pending work resumes automatically.`,
        dedupeKey: `late:${schedule.key}:${due.toISOString()}`,
      });
    }
    const result = await startWorkflowRun(db, {
      trigger: "schedule",
      scheduleId: schedule.id,
      scheduledFor: due,
      idempotencyKey: `schedule:${schedule.key}:${due.toISOString()}`,
      kind: schedule.workflow_kind as WorkflowKind,
    });
    if (result.started) fired += 1;
    else await audit(db, { actorType: "system", action: "schedule.not_started", entityType: "schedule", entityId: schedule.id, details: { reason: result.reason } });
  }
  return fired;
}
