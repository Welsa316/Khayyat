import {
  audit,
  blockApplication,
  createTask,
  getFlags,
  getSettings,
  openHumanAction,
  transitionApplication,
  withTransaction,
  type Db,
  type DbClient,
} from "@ra/database";
import { ACTIVE_PREPARATION_STATUSES, type ApplicationStatus, type TaskKind } from "@ra/shared";
import { primaryCandidateId } from "./context.js";

// The production line's deterministic half. Every qualified job becomes an
// application with its own durable state; each tick advances every
// application one step if it can. Each application is advanced in its own
// transaction, so one that fails (bad data, a crashed task) never holds up
// the rest. Task keys carry the document revision and the failure cycle, so
// repeated ticks never duplicate work and retries get fresh keys.

const STEP_AGENT: Partial<Record<TaskKind, string>> = {
  employer_research: "employer_researcher",
  resume_generation: "resume_architect",
  cover_letter_generation: "application_writer",
  document_qa: "document_qa_auditor",
  application_preparation: "application_operator",
};

interface PipelineApp {
  id: string;
  status: ApplicationStatus;
  job_id: string;
  employer_id: string;
  document_revisions: number;
  failure_count: number;
  research_id: string | null;
  form_plan: { fields?: { required: boolean; status: string; value: string | null }[] } | null;
  browser_result: unknown;
  browser_prep_approved_at: Date | null;
  status_changed_at: Date;
  routing: string | null;
  qualification_score: number | null;
}

interface AppTask {
  id: string;
  kind: TaskKind;
  status: string;
  idempotency_key: string;
  created_at: Date;
}

const IN_FLIGHT = ["queued", "leased", "deferred"];

export interface PipelineTick {
  opened: number;
  advanced: number;
  errors: { applicationId: string; error: string }[];
}

/** Turn today's best qualified jobs into applications, within the daily and active caps. */
export async function openNewApplications(db: Db, timezone: string): Promise<number> {
  return withTransaction(db, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('pipeline:open'))`);
    const settings = await getSettings(client);
    const candidateId = await primaryCandidateId(client);
    if (!candidateId) return 0;
    const today = (
      await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM applications
          WHERE created_at >= (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1) AND NOT is_test`,
        [timezone],
      )
    ).rows[0]!.n;
    const active = (
      await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM applications WHERE status = ANY($1::text[]) AND NOT is_test`, [ACTIVE_PREPARATION_STATUSES])
    ).rows[0]!.n;
    const room = Math.min(settings.max_new_applications_per_day - today, settings.max_active_applications - active);
    if (room <= 0) return 0;

    // Previously rejected, dismissed or applied-to jobs never come back: the
    // job must be active and shortlisted, and no application may exist for it
    // or for the same employer and title (the database enforces the latter).
    const candidates = await client.query<{ job_id: string; evaluation_id: string; routing: string; qualification_score: number; url: string | null }>(
      `SELECT j.id AS job_id, ev.id AS evaluation_id, ev.routing, ev.qualification_score,
              COALESCE(j.application_url, (SELECT p.source_url FROM job_postings p WHERE p.job_id = j.id ORDER BY p.is_active DESC, p.last_seen_at DESC LIMIT 1)) AS url
         FROM jobs j
         JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current AND ev.candidate_id = $1
        WHERE j.is_active AND j.pipeline_status = 'shortlisted' AND NOT j.is_test
          AND ev.routing IN ('priority', 'secondary') AND ev.verdict IN ('qualified', 'stretch')
          AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.candidate_id = $1 AND a.job_id = j.id)
          AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.candidate_id = $1 AND a.employer_id = j.employer_id
                            AND a.normalized_title = j.normalized_title AND (a.status <> 'withdrawn' OR a.submitted_at IS NOT NULL))
        ORDER BY CASE ev.routing WHEN 'priority' THEN 0 ELSE 1 END, ev.qualification_score DESC, ev.created_at
        LIMIT $2`,
      [candidateId, room],
    );
    let opened = 0;
    for (const c of candidates.rows) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO applications (candidate_id, job_id, status, evaluation_id, routing, qualification_score, application_url, lane)
         VALUES ($1, $2, 'qualified', $3, $4, $5, $6, 'human')
         ON CONFLICT DO NOTHING RETURNING id`,
        [candidateId, c.job_id, c.evaluation_id, c.routing === "priority" ? "priority" : "secondary", c.qualification_score, c.url],
      );
      const id = inserted.rows[0]?.id;
      if (!id) continue;
      await client.query(
        `INSERT INTO application_events (application_id, event_type, to_status, actor, details) VALUES ($1, 'opened', 'qualified', 'pipeline', $2)`,
        [id, JSON.stringify({ routing: c.routing, score: c.qualification_score })],
      );
      opened += 1;
    }
    if (opened) await audit(client, { actorType: "system", action: "pipeline.opened", details: { opened } });
    return opened;
  });
}

function stepKey(app: PipelineApp, kind: TaskKind, extra = ""): string {
  return `app:${app.id}:${kind}:r${app.document_revisions}:f${app.failure_count}${extra}`;
}

async function queueStep(client: DbClient, app: PipelineApp, kind: TaskKind, extra = "", priority?: number): Promise<boolean> {
  const { created } = await createTask(client, {
    workflowRunId: null,
    applicationId: app.id,
    kind,
    agentKey: STEP_AGENT[kind] ?? null,
    input: { applicationId: app.id },
    idempotencyKey: stepKey(app, kind, extra),
    // Priority applications and higher scores go first; later steps finish
    // packages before new ones start.
    priority: priority ?? (app.routing === "priority" ? 60 : 40) + Math.round((app.qualification_score ?? 0) / 10) + STEP_ORDER.indexOf(kind),
    maxAttempts: 3,
  });
  return created;
}

const STEP_ORDER: TaskKind[] = ["employer_research", "resume_generation", "cover_letter_generation", "document_qa", "application_preparation", "browser_preparation"];

/** The step this application failed in maps to the step it restarts from. */
const RESTART_FROM: Partial<Record<ApplicationStatus, ApplicationStatus>> = {
  researching: "researching",
  generating_documents: "generating_documents",
  qa_pending: "generating_documents",
  preparing_application: "preparing_application",
};

async function failApplication(client: DbClient, app: PipelineApp, task: AppTask): Promise<void> {
  const error = (await client.query<{ last_error: string | null }>(`SELECT last_error FROM tasks WHERE id = $1`, [task.id])).rows[0]?.last_error ?? "task failed";
  const restart = RESTART_FROM[app.status] ?? "qualified";
  await client.query(`UPDATE applications SET failure_count = failure_count + 1, last_error = $2 WHERE id = $1`, [app.id, error.slice(0, 2000)]);
  await transitionApplication(client, {
    applicationId: app.id,
    to: "failed",
    actor: "pipeline",
    eventType: "step_failed",
    details: { step: task.kind, error: error.slice(0, 500) },
    set: { last_completed_step: app.status },
  });
  const job = (await client.query<{ title: string; employer: string }>(
    `SELECT j.title, e.name AS employer FROM jobs j JOIN employers e ON e.id = j.employer_id WHERE j.id = $1`,
    [app.job_id],
  )).rows[0];
  await openHumanAction(client, {
    kind: "task_failed",
    title: `${task.kind.replace(/_/g, " ")} failed: ${job?.title ?? "application"} at ${job?.employer ?? "employer"}`,
    detail: `The step failed after its retries. Other applications are unaffected. Last error: ${error.slice(0, 600)}`,
    priority: "normal",
    dedupeKey: `application:${app.id}:failed:${app.failure_count + 1}`,
    jobId: app.job_id,
    taskId: task.id,
    applicationId: app.id,
    requiredAction: "Check the error. If it was transient, mark this done to retry the step; otherwise withdraw the application.",
    resumeInstructions: `Marking this done restarts the application at "${restart.replace(/_/g, " ")}" with fresh task attempts.`,
    resumeToStatus: restart,
    lastCompletedStep: app.status,
  });
}

/** After a transition, continue straight into the next step in the same transaction. */
async function chain(client: DbClient, app: PipelineApp, next: ApplicationStatus, coverLetterMode: string, requireBrowserApproval: boolean): Promise<true> {
  const changedAt = (await client.query<{ status_changed_at: Date }>(`SELECT status_changed_at FROM applications WHERE id = $1`, [app.id])).rows[0]!.status_changed_at;
  await advanceOne(client, { ...app, status: next, status_changed_at: changedAt }, coverLetterMode, requireBrowserApproval);
  return true;
}

/** Advance one application through every step it can take now. Returns true when something changed. */
async function advanceOne(client: DbClient, app: PipelineApp, coverLetterMode: string, requireBrowserApproval: boolean): Promise<boolean> {
  const tasks = (
    await client.query<AppTask>(`SELECT id, kind, status, idempotency_key, created_at FROM tasks WHERE application_id = $1 ORDER BY created_at`, [app.id])
  ).rows;
  if (tasks.some((t) => IN_FLIGHT.includes(t.status))) return false;
  const byKey = new Map(tasks.map((t) => [t.idempotency_key, t]));
  const step = (kind: TaskKind, extra = "") => byKey.get(stepKey(app, kind, extra));

  switch (app.status) {
    case "qualified": {
      await transitionApplication(client, { applicationId: app.id, to: "researching", actor: "pipeline" });
      return chain(client, app, "researching", coverLetterMode, requireBrowserApproval);
    }
    case "researching": {
      const settings = await getSettings(client);
      const cached = await client.query<{ id: string }>(
        `SELECT id FROM employer_research WHERE employer_id = $1 AND expires_at > now() AND legitimacy <> 'concerns'
           AND researched_at > now() - make_interval(days => $2) ORDER BY researched_at DESC LIMIT 1`,
        [app.employer_id, settings.research_cache_days],
      );
      if (cached.rows[0]) {
        await client.query(`UPDATE applications SET research_id = $2 WHERE id = $1`, [app.id, cached.rows[0].id]);
        await transitionApplication(client, {
          applicationId: app.id, to: "generating_documents", actor: "pipeline", eventType: "research_reused",
          details: { researchId: cached.rows[0].id }, set: { last_completed_step: "employer research (cached)" },
        });
        return chain(client, app, "generating_documents", coverLetterMode, requireBrowserApproval);
      }
      const t = step("employer_research");
      if (t?.status === "failed") return failApplication(client, app, t).then(() => true);
      if (!t) return queueStep(client, app, "employer_research");
      return false;
    }
    case "generating_documents": {
      const resume = step("resume_generation");
      if (!resume) return queueStep(client, app, "resume_generation");
      if (resume.status === "failed") return failApplication(client, app, resume).then(() => true);
      if (resume.status !== "succeeded") return false;
      if (coverLetterMode !== "never") {
        const letter = step("cover_letter_generation");
        if (!letter) return queueStep(client, app, "cover_letter_generation");
        if (letter.status === "failed") return failApplication(client, app, letter).then(() => true);
        if (letter.status !== "succeeded") return false;
      }
      await transitionApplication(client, { applicationId: app.id, to: "qa_pending", actor: "pipeline", set: { last_completed_step: "documents generated" } });
      return chain(client, app, "qa_pending", coverLetterMode, requireBrowserApproval);
    }
    case "qa_pending": {
      const qa = step("document_qa");
      if (!qa) return queueStep(client, app, "document_qa");
      if (qa.status === "failed") return failApplication(client, app, qa).then(() => true);
      return false; // the QA result writer moves the application on
    }
    case "documents_ready": {
      await transitionApplication(client, { applicationId: app.id, to: "queued_for_application", actor: "pipeline" });
      return chain(client, app, "queued_for_application", coverLetterMode, requireBrowserApproval);
    }
    case "queued_for_application": {
      await transitionApplication(client, { applicationId: app.id, to: "preparing_application", actor: "pipeline" });
      return chain(client, app, "preparing_application", coverLetterMode, requireBrowserApproval);
    }
    case "preparing_application": {
      if (!app.form_plan) {
        const prep = step("application_preparation");
        if (!prep) return queueStep(client, app, "application_preparation");
        if (prep.status === "failed") return failApplication(client, app, prep).then(() => true);
        return false;
      }
      // Required questions only Walid can answer block this one application.
      const open = (app.form_plan.fields ?? []).filter((f) => f.required && (f.status === "needs_human" || f.status === "sensitive") && !f.value);
      if (open.length) {
        await blockApplication(client, {
          applicationId: app.id,
          kind: open.some((f) => f.status === "sensitive") ? "sensitive_answer" : "unknown_question",
          title: `${open.length} application question(s) need your answer`,
          detail: "The form asks for something the verified profile does not settle (or a sensitive commitment). Answer them on the application page.",
          requiredAction: "Open the application, answer the highlighted questions, and save.",
          resumeInstructions: "Mark this done after saving your answers; preparation continues from the answer plan.",
          resumeToStatus: "preparing_application",
          lastCompletedStep: "form inspected and answer plan drafted",
          actor: "pipeline",
        });
        return true;
      }
      const approved = app.browser_prep_approved_at != null || !requireBrowserApproval;
      if (approved && !app.browser_result) {
        const runs = tasks.filter((t) => t.kind === "browser_preparation" && t.created_at >= app.status_changed_at);
        const last = runs.at(-1);
        if (last?.status === "failed") return failApplication(client, app, last).then(() => true);
        return queueStep(client, app, "browser_preparation", `:b${tasks.filter((t) => t.kind === "browser_preparation").length}`);
      }
      await transitionApplication(client, {
        applicationId: app.id, to: "ready_for_submission", actor: "pipeline",
        set: { last_completed_step: app.browser_result ? "form filled in the browser" : "answer plan ready" },
      });
      await openReadyAction(client, app.id, Boolean(app.browser_result));
      return true;
    }
    default:
      return false;
  }
}

/** The one human step every application reaches: Walid submits it himself. */
export async function openReadyAction(client: DbClient, applicationId: string, browserPrepared: boolean): Promise<void> {
  const row = (
    await client.query<{ job_id: string; title: string; employer: string; url: string | null }>(
      `SELECT a.job_id, j.title, e.name AS employer, a.application_url AS url
         FROM applications a JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = j.employer_id WHERE a.id = $1`,
      [applicationId],
    )
  ).rows[0]!;
  const docs = (
    await client.query<{ id: string }>(
      `SELECT DISTINCT ON (kind) id FROM document_versions WHERE application_id = $1 AND qa_status = 'passed' ORDER BY kind, version DESC`,
      [applicationId],
    )
  ).rows.map((d) => d.id);
  await openHumanAction(client, {
    kind: "final_submission_approval",
    title: `Ready to submit: ${row.title} at ${row.employer}`,
    detail: browserPrepared
      ? "The form is filled in the agency's Chrome window and stopped before Submit. Review every field, then click Submit yourself."
      : "The QA-passed resume, cover letter and answer plan are ready. Submit through the employer's site (or approve browser preparation first).",
    priority: "high",
    dedupeKey: `application:${applicationId}:final_submission_approval`,
    jobId: row.job_id,
    applicationId,
    applicationUrl: row.url,
    lastCompletedStep: browserPrepared ? "form filled in the browser" : "documents passed QA; answer plan ready",
    requiredAction: "Submit the application yourself, then record the confirmation (page, email or reference number) on the application.",
    resumeInstructions: "Recording the submission with evidence marks it submitted; without evidence it stays 'submission unverified'.",
    documentIds: docs,
  });
}

export async function advancePipeline(db: Db, timezone: string): Promise<PipelineTick> {
  const opened = await openNewApplications(db, timezone);
  const flags = await getFlags(db);
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM applications WHERE status = ANY($1::text[]) ORDER BY qualification_score DESC NULLS LAST, created_at`,
    [ACTIVE_PREPARATION_STATUSES],
  );
  let advanced = 0;
  const errors: PipelineTick["errors"] = [];
  for (const { id } of rows) {
    try {
      const changed = await withTransaction(db, async (client) => {
        const app = (
          await client.query<PipelineApp>(
            `SELECT a.id, a.status, a.job_id, a.employer_id, a.document_revisions, a.failure_count, a.research_id, a.form_plan,
                    a.browser_result, a.browser_prep_approved_at, a.status_changed_at, a.routing, a.qualification_score
               FROM applications a WHERE a.id = $1 FOR UPDATE SKIP LOCKED`,
            [id],
          )
        ).rows[0];
        if (!app || !ACTIVE_PREPARATION_STATUSES.includes(app.status)) return false;
        return advanceOne(client, app, flags.cover_letter_mode, flags.browser_prep_requires_approval);
      });
      if (changed) advanced += 1;
    } catch (err) {
      // Isolate the failure: record it on this application and keep going.
      const message = (err as Error).message.slice(0, 1000);
      errors.push({ applicationId: id, error: message });
      await db.query(`UPDATE applications SET last_error = $2 WHERE id = $1`, [id, message]).catch(() => undefined);
    }
  }
  return { opened, advanced, errors };
}

/**
 * 08:30 reconciliation: applications whose posting has closed are withdrawn
 * (with their open tasks and actions closed), so nothing is prepared for a
 * job that no longer exists.
 */
export async function reconcilePipeline(db: Db): Promise<{ withdrawn: number }> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT a.id FROM applications a JOIN jobs j ON j.id = a.job_id
      WHERE NOT j.is_active AND a.status = ANY($1::text[])`,
    [[...ACTIVE_PREPARATION_STATUSES, "needs_human_action", "failed", "ready_for_submission"]],
  );
  let withdrawn = 0;
  const preSubmission = [...ACTIVE_PREPARATION_STATUSES, "needs_human_action", "failed", "ready_for_submission"] as ApplicationStatus[];
  for (const { id } of rows) {
    try {
    await withTransaction(db, async (client) => {
      await transitionApplication(client, { applicationId: id, to: "withdrawn", actor: "reconciliation", eventType: "posting_closed", expectedFrom: preSubmission });
      await client.query(
        `UPDATE tasks SET status = 'cancelled', finished_at = now(), last_error = 'Cancelled: the posting closed'
          WHERE application_id = $1 AND status IN ('queued', 'deferred')`,
        [id],
      );
      await client.query(
        `UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = 'Posting closed'
          WHERE application_id = $1 AND status = 'open'`,
        [id],
      );
    });
    withdrawn += 1;
    } catch {
      // It moved on (for example, Walid submitted it meanwhile): leave it alone.
    }
  }
  await audit(db, { actorType: "system", action: "pipeline.reconciled", details: { withdrawn } });
  return { withdrawn };
}
