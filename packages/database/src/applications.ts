import { createHash } from "node:crypto";
import { canTransition, type ApplicationStatus, type HumanActionKind } from "@ra/shared";
import { audit, openHumanAction } from "./audit.js";
import type { Queryable } from "./pool.js";

// The only code path that changes an application's status. The database
// trigger enforces the same transition table, so a bug here (or a hand-written
// UPDATE) cannot skip a step or mark a submission without evidence.

export class IllegalTransitionError extends Error {
  constructor(
    readonly applicationId: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`Application ${applicationId} cannot move from ${from} to ${to}.`);
  }
}

export interface TransitionArgs {
  applicationId: string;
  to: ApplicationStatus;
  actor: string;
  eventType?: string;
  details?: Record<string, unknown>;
  /** Refuse unless the application is currently in one of these states. */
  expectedFrom?: readonly ApplicationStatus[];
  /** Extra columns to set in the same statement. */
  set?: Partial<Record<"last_completed_step" | "blocked_reason" | "last_error" | "lane", string | null>>;
}

export async function transitionApplication(db: Queryable, args: TransitionArgs): Promise<{ from: ApplicationStatus; to: ApplicationStatus }> {
  const { rows } = await db.query<{ status: ApplicationStatus }>(`SELECT status FROM applications WHERE id = $1 FOR UPDATE`, [args.applicationId]);
  const current = rows[0];
  if (!current) throw new Error(`Application ${args.applicationId} does not exist.`);
  if (args.expectedFrom && !args.expectedFrom.includes(current.status)) {
    throw new IllegalTransitionError(args.applicationId, current.status, args.to);
  }
  if (current.status === args.to) return { from: current.status, to: args.to };
  if (!canTransition(current.status, args.to)) throw new IllegalTransitionError(args.applicationId, current.status, args.to);

  const sets = ["status = $2"];
  const params: unknown[] = [args.applicationId, args.to];
  for (const [column, value] of Object.entries(args.set ?? {})) {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  }
  if (args.to !== "needs_human_action" && args.to !== "failed") sets.push("blocked_reason = NULL");
  await db.query(`UPDATE applications SET ${sets.join(", ")} WHERE id = $1`, params);
  await db.query(
    `INSERT INTO application_events (application_id, event_type, from_status, to_status, actor, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [args.applicationId, args.eventType ?? "status_changed", current.status, args.to, args.actor, args.details ? JSON.stringify(args.details) : null],
  );
  return { from: current.status, to: args.to };
}

export async function recordApplicationEvent(
  db: Queryable,
  applicationId: string,
  eventType: string,
  actor: string,
  details?: Record<string, unknown>,
): Promise<void> {
  await db.query(
    `INSERT INTO application_events (application_id, event_type, actor, details) VALUES ($1, $2, $3, $4)`,
    [applicationId, eventType, actor, details ? JSON.stringify(details) : null],
  );
}

export interface BlockArgs {
  applicationId: string;
  kind: HumanActionKind;
  title: string;
  detail: string;
  requiredAction: string;
  resumeInstructions: string;
  /** Where the application resumes once Walid marks the action done. */
  resumeToStatus: ApplicationStatus;
  lastCompletedStep: string;
  actor: string;
  priority?: "high" | "normal" | "low";
  taskId?: string | null;
  documentIds?: string[];
}

/**
 * Pause one application for a human. Only this application stops; the
 * pipeline keeps advancing every other one.
 */
export async function blockApplication(db: Queryable, args: BlockArgs): Promise<void> {
  const { rows } = await db.query<{ job_id: string; application_url: string | null }>(
    `SELECT job_id, application_url FROM applications WHERE id = $1`,
    [args.applicationId],
  );
  const app = rows[0];
  if (!app) throw new Error(`Application ${args.applicationId} does not exist.`);
  await transitionApplication(db, {
    applicationId: args.applicationId,
    to: "needs_human_action",
    actor: args.actor,
    eventType: "blocked",
    details: { kind: args.kind, reason: args.title },
    set: { blocked_reason: args.title, last_completed_step: args.lastCompletedStep },
  });
  await openHumanAction(db, {
    kind: args.kind,
    title: args.title,
    detail: args.detail,
    priority: args.priority ?? "normal",
    dedupeKey: `application:${args.applicationId}:${args.kind}`,
    jobId: app.job_id,
    taskId: args.taskId ?? null,
    applicationId: args.applicationId,
    applicationUrl: app.application_url,
    lastCompletedStep: args.lastCompletedStep,
    requiredAction: args.requiredAction,
    resumeInstructions: args.resumeInstructions,
    resumeToStatus: args.resumeToStatus,
    documentIds: args.documentIds ?? [],
  });
}

/**
 * Close a human action. When it belongs to a blocked application, the
 * application resumes at the step the action named and the pipeline picks it
 * up on its next tick.
 */
export async function resolveHumanAction(
  db: Queryable,
  actionId: string,
  args: { verb: "resolve" | "dismiss"; note: string | null; actor: string },
): Promise<{ resumedApplicationId: string | null; resumedTo: string | null }> {
  const { rows } = await db.query<{ id: string; status: string; application_id: string | null; resume_to_status: string | null }>(
    `SELECT id, status, application_id, resume_to_status FROM human_actions WHERE id = $1 FOR UPDATE`,
    [actionId],
  );
  const action = rows[0];
  if (!action) throw new Error("Human action not found.");
  if (action.status !== "open") return { resumedApplicationId: null, resumedTo: null };
  await db.query(
    `UPDATE human_actions SET status = $2, resolved_at = now(), resolution_note = $3 WHERE id = $1`,
    [actionId, args.verb === "resolve" ? "resolved" : "dismissed", args.note],
  );
  if (args.verb !== "resolve" || !action.application_id || !action.resume_to_status) return { resumedApplicationId: null, resumedTo: null };

  // Resume only if nothing else still blocks this application.
  const others = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM human_actions WHERE application_id = $1 AND status = 'open' AND id <> $2 AND resume_to_status IS NOT NULL`,
    [action.application_id, actionId],
  );
  if (others.rows[0]!.n > 0) return { resumedApplicationId: null, resumedTo: null };
  const app = await db.query<{ status: ApplicationStatus }>(`SELECT status FROM applications WHERE id = $1`, [action.application_id]);
  const current = app.rows[0]?.status;
  if (current !== "needs_human_action" && current !== "failed") return { resumedApplicationId: null, resumedTo: null };
  const to = action.resume_to_status as ApplicationStatus;
  await transitionApplication(db, {
    applicationId: action.application_id,
    to,
    actor: args.actor,
    eventType: "resumed",
    details: { humanActionId: actionId, note: args.note },
  });
  return { resumedApplicationId: action.application_id, resumedTo: to };
}

export interface EvidenceInput {
  kind: "confirmation_page" | "confirmation_email" | "screenshot" | "ats_reference" | "ats_receipt" | "other";
  uri?: string | null;
  referenceCode?: string | null;
  notes?: string | null;
  recordedBy: string;
  fileBytes?: Buffer | null;
  fileMime?: string | null;
}

export function submissionKey(applicationId: string, attempt = 1): string {
  return createHash("sha256").update(`submission:${applicationId}:${attempt}`).digest("hex");
}

/**
 * Record a submission. Claiming the submission key first makes a second,
 * concurrent or repeated submission of the same application fail instead of
 * producing a duplicate. Without evidence the result is submission_unverified.
 */
export async function recordSubmission(
  db: Queryable,
  args: { applicationId: string; via: "manual" | "browser_assisted" | "email" | "mock_ats"; actor: string; evidence: EvidenceInput | null },
): Promise<ApplicationStatus> {
  const { rows } = await db.query<{ status: ApplicationStatus; submission_key: string | null }>(
    `SELECT status, submission_key FROM applications WHERE id = $1 FOR UPDATE`,
    [args.applicationId],
  );
  const app = rows[0];
  if (!app) throw new Error("Application not found.");
  if (app.status === "submitted") return "submitted";
  if (app.status === "submission_unverified") {
    if (!args.evidence) return "submission_unverified";
    await insertEvidence(db, args.applicationId, args.evidence);
    await transitionApplication(db, { applicationId: args.applicationId, to: "submitted", actor: args.actor, eventType: "verified" });
    return "submitted";
  }
  if (app.status !== "ready_for_submission" && app.status !== "submitting") {
    throw new IllegalTransitionError(args.applicationId, app.status, "submitting");
  }
  if (app.status === "ready_for_submission") {
    await db.query(`UPDATE applications SET submission_key = $2 WHERE id = $1`, [args.applicationId, submissionKey(args.applicationId)]);
    await transitionApplication(db, { applicationId: args.applicationId, to: "submitting", actor: args.actor, eventType: "submission_started" });
  }
  await db.query(`UPDATE applications SET submitted_at = now(), submitted_via = $2 WHERE id = $1`, [args.applicationId, args.via]);
  if (args.evidence) {
    await insertEvidence(db, args.applicationId, args.evidence);
    await transitionApplication(db, { applicationId: args.applicationId, to: "submitted", actor: args.actor, eventType: "submitted", details: { via: args.via } });
    await audit(db, { actorType: "user", actorId: args.actor, action: "application.submitted", entityType: "application", entityId: args.applicationId });
    return "submitted";
  }
  await transitionApplication(db, {
    applicationId: args.applicationId,
    to: "submission_unverified",
    actor: args.actor,
    eventType: "submitted_without_evidence",
    details: { via: args.via },
  });
  return "submission_unverified";
}

async function insertEvidence(db: Queryable, applicationId: string, e: EvidenceInput): Promise<void> {
  if (!e.uri && !e.referenceCode && !e.fileBytes && !e.notes) throw new Error("Evidence needs a reference, a link, a file or a description.");
  await db.query(
    `INSERT INTO submission_evidence (application_id, kind, uri, reference_code, notes, recorded_by, file_bytes, file_mime)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [applicationId, e.kind, e.uri ?? null, e.referenceCode ?? null, e.notes ?? null, e.recordedBy, e.fileBytes ?? null, e.fileMime ?? null],
  );
}
