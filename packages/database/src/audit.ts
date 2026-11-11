import type { HumanActionKind } from "@ra/shared";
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
  kind: HumanActionKind;
  title: string;
  detail: string;
  priority?: "high" | "normal" | "low";
  dedupeKey: string;
  jobId?: string | null;
  taskId?: string | null;
  workflowRunId?: string | null;
  applicationId?: string | null;
  applicationUrl?: string | null;
  lastCompletedStep?: string | null;
  requiredAction?: string | null;
  resumeInstructions?: string | null;
  /** Where the application goes when the action is marked done. */
  resumeToStatus?: string | null;
  documentIds?: string[];
}

/** Open a human action unless an open one with the same dedupe key exists. */
export async function openHumanAction(db: Queryable, input: HumanActionInput): Promise<void> {
  await db.query(
    `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, task_id, workflow_run_id, application_id,
                                application_url, last_completed_step, required_action, resume_instructions, resume_to_status, document_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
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
      input.applicationId ?? null,
      input.applicationUrl ?? null,
      input.lastCompletedStep ?? null,
      input.requiredAction ?? null,
      input.resumeInstructions ?? null,
      input.resumeToStatus ?? null,
      input.documentIds ?? [],
    ],
  );
}
