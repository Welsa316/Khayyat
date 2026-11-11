import type { Queryable } from "./pool.js";

export interface AuditEntry {
  actorType: "system" | "worker" | "user" | "agent";
  actorId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  details?: Record<string, unknown> | null;
}

export async function audit(db: Queryable, entry: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      entry.actorType,
      entry.actorId ?? null,
      entry.action,
      entry.entityType ?? null,
      entry.entityId ?? null,
      entry.details ? JSON.stringify(entry.details) : null,
    ],
  );
}

export interface HumanActionInput {
  kind: "verify_information" | "auth_required" | "task_failed" | "review_shortlist" | "usage_limit" | "configuration" | "source_failing";
  title: string;
  detail: string;
  priority?: "high" | "normal" | "low";
  dedupeKey: string;
  jobId?: string | null;
  taskId?: string | null;
  workflowRunId?: string | null;
}

/** Open a human action unless an open one with the same dedupe key exists. */
export async function openHumanAction(db: Queryable, input: HumanActionInput): Promise<void> {
  await db.query(
    `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, task_id, workflow_run_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (dedupe_key) WHERE status = 'open' DO NOTHING`,
    [
      input.kind,
      input.title,
      input.detail,
      input.priority ?? "normal",
      input.dedupeKey,
      input.jobId ?? null,
      input.taskId ?? null,
      input.workflowRunId ?? null,
    ],
  );
}
