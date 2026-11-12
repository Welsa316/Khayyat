import {
  audit,
  recordApplicationEvent,
  recordSubmission,
  transitionApplication,
  withTransaction,
  type Db,
} from "@ra/database";
import { SUBMITTED_STATUSES, type ApplicationStatus, type FormPlan } from "@ra/shared";
import { PIPELINE_COLUMNS } from "@ra/shared";
import type { ApplicationDetailDto, PipelineDto } from "@ra/shared/api-types";
import { Router } from "express";
import { z } from "zod";
import type { Orchestrator } from "../orchestrator/loop.js";
import { ACTION_SQL, APPLICATION_SQL, iso, JOB_LIST_SQL, toAction, toApplication, toEvaluation, toJobListItem } from "./mappers.js";

// The application board and every human step of the lifecycle. Nothing here
// submits anything to an employer: "record submission" stores the evidence of
// a submission Walid made himself.

const id = (raw: unknown) => z.string().uuid().parse(raw);

const PRE_SUBMISSION: ApplicationStatus[] = [
  "qualified", "researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application",
  "preparing_application", "needs_human_action", "ready_for_submission", "failed",
];

export function applicationsRouter(db: Db, orchestrator: Orchestrator): Router {
  const router = Router();

  router.get("/pipeline", async (req, res) => {
    const includeTests = req.query.includeTests === "true";
    const { rows } = await db.query(`${APPLICATION_SQL} ${includeTests ? "" : "WHERE NOT a.is_test"} ORDER BY a.qualification_score DESC NULLS LAST, a.updated_at DESC`);
    const apps = rows.map(toApplication);
    const dto: PipelineDto = {
      columns: PIPELINE_COLUMNS.map((c) => ({ key: c.key, label: c.label, applications: apps.filter((a) => (c.statuses as string[]).includes(a.status)) })),
    };
    res.json(dto);
  });

  router.get("/applications", async (req, res) => {
    const status = z.string().max(40).optional().parse(req.query.status);
    const { rows } = await db.query(`${APPLICATION_SQL} ${status ? "WHERE a.status = $1" : ""} ORDER BY a.updated_at DESC LIMIT 300`, status ? [status] : []);
    res.json({ items: rows.map(toApplication) });
  });

  router.get("/applications/:id", async (req, res) => {
    const appId = id(req.params.id);
    const row = (await db.query(`${APPLICATION_SQL} WHERE a.id = $1`, [appId])).rows[0];
    if (!row) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    const application = toApplication(row);
    const [job, postings, reqs, ev, research, docs, reviews, evidence, events, tasks, actions] = await Promise.all([
      db.query(`${JOB_LIST_SQL} WHERE j.id = $1`, [row.job_id]),
      db.query(
        `SELECT s.display_name, s.adapter, p.source_url, p.apply_url, p.first_seen_at, p.last_seen_at, p.is_active
           FROM job_postings p JOIN discovery_sources s ON s.id = p.source_id WHERE p.job_id = $1 ORDER BY p.last_seen_at DESC`,
        [row.job_id],
      ),
      db.query(`SELECT kind, text FROM job_requirements WHERE job_id = $1 ORDER BY kind, ordinal`, [row.job_id]),
      db.query(`SELECT * FROM job_evaluations WHERE ${row.evaluation_id ? "id = $1" : "job_id = $1 AND is_current"}`, [row.evaluation_id ?? row.job_id]),
      row.research_id ? db.query(`SELECT * FROM employer_research WHERE id = $1`, [row.research_id]) : Promise.resolve({ rows: [] as any[] }),
      db.query(
        `SELECT d.id, d.kind, d.version, d.qa_status, d.producing_agent, d.model_used, d.page_count, d.created_at, d.structured_content,
                pv.version AS profile_version, EXISTS (SELECT 1 FROM document_files f WHERE f.document_version_id = d.id AND f.format = 'pdf') AS has_pdf
           FROM document_versions d LEFT JOIN candidate_profile_versions pv ON pv.id = d.profile_version_id
          WHERE d.application_id = $1 ORDER BY d.kind, d.version DESC`,
        [appId],
      ),
      db.query(`SELECT * FROM document_qa_reviews WHERE application_id = $1 ORDER BY created_at DESC`, [appId]),
      db.query(`SELECT id, kind, uri, reference_code, notes, recorded_by, captured_at FROM submission_evidence WHERE application_id = $1 ORDER BY captured_at`, [appId]),
      db.query(`SELECT * FROM application_events WHERE application_id = $1 ORDER BY created_at DESC LIMIT 200`, [appId]),
      db.query(
        `SELECT t.id, t.kind, t.status, t.attempts, t.last_error, t.created_at, t.finished_at, COALESCE(t.model_override, a.model) AS model
           FROM tasks t LEFT JOIN agent_configs a ON a.agent_key = t.agent_key WHERE t.application_id = $1 ORDER BY t.created_at`,
        [appId],
      ),
      db.query(`${ACTION_SQL} WHERE h.application_id = $1 AND h.status = 'open' ORDER BY h.created_at DESC`, [appId]),
    ]);
    const findings = ev.rows[0]
      ? (await db.query(`SELECT kind, requirement, evidence FROM evaluation_findings WHERE evaluation_id = $1 ORDER BY kind, ordinal`, [ev.rows[0].id])).rows
      : [];
    const requirements = { required: [], preferred: [], knockout: [], responsibility: [], benefit: [] } as ApplicationDetailDto["job"]["requirements"];
    for (const r of reqs.rows) requirements[r.kind as keyof typeof requirements]?.push(r.text);
    const r0 = research.rows[0];
    const plan = row.form_plan as FormPlan | null;
    const status = application.status as ApplicationStatus;
    const dto: ApplicationDetailDto = {
      application,
      job: {
        ...toJobListItem(job.rows[0]),
        department: null,
        description: null,
        remoteRestrictions: null,
        postings: postings.rows.map((p) => ({
          source: p.display_name, adapter: p.adapter, url: p.source_url, applyUrl: p.apply_url,
          firstSeenAt: iso(p.first_seen_at)!, lastSeenAt: iso(p.last_seen_at)!, isActive: p.is_active,
        })),
        requirements,
        triage: null,
        evaluation: ev.rows[0] ? toEvaluation(ev.rows[0], findings) : null,
        application: null,
      },
      research: r0
        ? {
            id: r0.id, summary: r0.summary, industry: r0.industry, sizeEstimate: r0.size_estimate, legitimacy: r0.legitimacy,
            legitimacySignals: r0.legitimacy_signals, stabilitySignals: r0.stability_signals, benefitsNotes: r0.benefits_notes,
            applicationProcessNotes: r0.application_process_notes, talkingPoints: r0.talking_points, redFlags: r0.red_flags,
            sources: r0.sources, modelUsed: r0.model_used, researchedAt: iso(r0.researched_at)!,
          }
        : null,
      documents: docs.rows.map((d) => ({
        id: d.id, kind: d.kind, version: d.version, qaStatus: d.qa_status, producingAgent: d.producing_agent, modelUsed: d.model_used,
        profileVersion: d.profile_version, pageCount: d.page_count, createdAt: iso(d.created_at)!, hasPdf: d.has_pdf,
        pdfUrl: `/api/documents/${d.id}/pdf`, htmlUrl: `/api/documents/${d.id}/html`, structured: d.structured_content,
      })),
      qaReviews: reviews.rows.map((q) => ({
        id: q.id, revision: q.revision, verdict: q.verdict, reviewerModel: q.reviewer_model, deterministicFindings: q.deterministic_findings,
        modelFindings: q.model_findings, createdAt: iso(q.created_at)!,
      })),
      formPlan: plan ? { adapter: plan.adapter, applicationUrl: plan.applicationUrl, inspected: plan.inspected, inspectionNote: plan.inspectionNote, fields: plan.fields } : null,
      browserResult: row.browser_result ? { ...row.browser_result, at: row.browser_result.at ?? null } : null,
      browserPrepApprovedAt: iso(row.browser_prep_approved_at),
      evidence: evidence.rows.map((e) => ({
        id: e.id, kind: e.kind, uri: e.uri, referenceCode: e.reference_code, notes: e.notes, recordedBy: e.recorded_by, capturedAt: iso(e.captured_at)!,
      })),
      events: events.rows.map((e) => ({
        id: e.id, eventType: e.event_type, fromStatus: e.from_status, toStatus: e.to_status, actor: e.actor, details: e.details, createdAt: iso(e.created_at)!,
      })),
      tasks: tasks.rows.map((t) => ({
        id: t.id, kind: t.kind, status: t.status, attempts: t.attempts, lastError: t.last_error, createdAt: iso(t.created_at)!,
        finishedAt: iso(t.finished_at), model: t.model,
      })),
      openActions: actions.rows.map(toAction),
      can: {
        approveBrowserPrep: (status === "ready_for_submission" || status === "preparing_application") && !row.browser_prep_approved_at && plan?.inspected === true,
        recordSubmission: status === "ready_for_submission" || status === "submitting" || status === "submission_unverified",
        withdraw: PRE_SUBMISSION.includes(status) || SUBMITTED_STATUSES.includes(status) && status !== "rejected_by_employer",
        regenerate: (status === "documents_ready" || status === "ready_for_submission" || status === "needs_human_action") && docs.rows.length > 0,
        answerQuestions: Boolean(plan?.fields.some((f) => f.status === "needs_human" || f.status === "sensitive" || f.status === "drafted")),
        recordOutcome: SUBMITTED_STATUSES.includes(status) && status !== "submission_unverified",
      },
    };
    res.json(dto);
  });

  // Documents are served same-origin to the signed-in dashboard only.
  router.get("/documents/:id/:format", async (req, res) => {
    const format = z.enum(["pdf", "html"]).parse(req.params.format);
    const { rows } = await db.query<{ bytes: Buffer; mime: string; kind: string; version: number }>(
      `SELECT f.bytes, f.mime, d.kind, d.version FROM document_files f JOIN document_versions d ON d.id = f.document_version_id
        WHERE f.document_version_id = $1 AND f.format = $2`,
      [id(req.params.id), format],
    );
    const file = rows[0];
    if (!file) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    const disposition = req.query.download === "1" ? "attachment" : "inline";
    res.setHeader("Content-Disposition", `${disposition}; filename="${file.kind}-v${file.version}.${format}"`);
    // Generated HTML is rendered from escaped text only; still, never let it run script.
    if (format === "html") res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    res.type(file.mime).send(file.bytes);
  });

  router.post("/applications/:id/approve-browser", async (req, res) => {
    const appId = id(req.params.id);
    await withTransaction(db, async (client) => {
      const { rows } = await client.query<{ status: ApplicationStatus }>(`SELECT status FROM applications WHERE id = $1 FOR UPDATE`, [appId]);
      const status = rows[0]?.status;
      if (status !== "ready_for_submission" && status !== "preparing_application") {
        throw Object.assign(new Error("Browser preparation can be approved once the documents passed QA and the form was inspected."), { status: 409 });
      }
      await client.query(`UPDATE applications SET browser_prep_approved_at = now(), browser_result = NULL WHERE id = $1`, [appId]);
      if (status === "ready_for_submission") {
        await transitionApplication(client, { applicationId: appId, to: "preparing_application", actor: "walid", eventType: "browser_prep_approved" });
        await client.query(
          `UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = 'Browser preparation approved'
            WHERE application_id = $1 AND kind = 'final_submission_approval' AND status = 'open'`,
          [appId],
        );
      } else {
        await recordApplicationEvent(client, appId, "browser_prep_approved", "walid");
      }
    });
    await audit(db, { actorType: "user", action: "application.browser_prep_approved", entityType: "application", entityId: appId });
    orchestrator.nudge(null);
    res.json({ ok: true });
  });

  router.patch("/applications/:id/answers", async (req, res) => {
    const appId = id(req.params.id);
    const answers = z.record(z.string().max(120), z.string().max(4000).nullable()).parse(req.body);
    await withTransaction(db, async (client) => {
      const { rows } = await client.query<{ form_plan: FormPlan | null; status: string }>(`SELECT form_plan, status FROM applications WHERE id = $1 FOR UPDATE`, [appId]);
      const plan = rows[0]?.form_plan;
      if (!plan) throw Object.assign(new Error("This application has no inspected form yet."), { status: 409 });
      for (const [fieldId, value] of Object.entries(answers)) {
        const field = plan.fields.find((f) => f.id === fieldId);
        if (!field) throw Object.assign(new Error(`Unknown field ${fieldId}.`), { status: 400 });
        if (value && field.options.length && !field.options.includes(value)) throw Object.assign(new Error(`"${value}" is not an option for ${field.label}.`), { status: 400 });
        Object.assign(field, value
          ? { value, status: "ready", answerSource: "human", note: "Answered by Walid" }
          : { value: null, status: field.status === "sensitive" ? "sensitive" : "needs_human", answerSource: "human", note: "Cleared by Walid" });
      }
      await client.query(`UPDATE applications SET form_plan = $2 WHERE id = $1`, [appId, JSON.stringify(plan)]);
      await recordApplicationEvent(client, appId, "answers_updated", "walid", { fields: Object.keys(answers) });
    });
    res.json({ ok: true });
  });

  const evidenceSchema = z.object({
    kind: z.enum(["confirmation_page", "confirmation_email", "screenshot", "ats_reference", "other"]),
    referenceCode: z.string().max(200).optional(),
    uri: z.string().url().max(1000).optional(),
    notes: z.string().max(2000).optional(),
  });

  router.post("/applications/:id/submission", async (req, res) => {
    const appId = id(req.params.id);
    const body = z.object({ evidence: evidenceSchema.nullable().default(null), via: z.enum(["manual", "browser_assisted", "email"]).default("manual") }).parse(req.body);
    const status = await withTransaction(db, async (client) => {
      const result = await recordSubmission(client, {
        applicationId: appId,
        via: body.via,
        actor: "walid",
        evidence: body.evidence ? { ...body.evidence, recordedBy: "walid" } : null,
      });
      await client.query(
        `UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = $2
          WHERE application_id = $1 AND status = 'open'
            AND (kind = 'final_submission_approval' OR (kind = 'submission_verification' AND $3))`,
        [appId, result === "submitted" ? "Submitted with evidence" : "Submitted; evidence pending", result === "submitted"],
      );
      return result;
    });
    res.json({ ok: true, status });
  });

  router.post("/applications/:id/withdraw", async (req, res) => {
    const appId = id(req.params.id);
    const { reason } = z.object({ reason: z.string().max(500).default("") }).parse(req.body ?? {});
    await withTransaction(db, async (client) => {
      await transitionApplication(client, { applicationId: appId, to: "withdrawn", actor: "walid", eventType: "withdrawn", details: { reason } });
      await client.query(`UPDATE tasks SET status = 'cancelled', finished_at = now(), last_error = 'Cancelled: application withdrawn' WHERE application_id = $1 AND status IN ('queued', 'deferred')`, [appId]);
      await client.query(`UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = 'Application withdrawn' WHERE application_id = $1 AND status = 'open'`, [appId]);
    });
    res.json({ ok: true });
  });

  router.post("/applications/:id/regenerate", async (req, res) => {
    const appId = id(req.params.id);
    const { note } = z.object({ note: z.string().max(1000).default("") }).parse(req.body ?? {});
    await withTransaction(db, async (client) => {
      const { rows } = await client.query<{ status: ApplicationStatus }>(`SELECT status FROM applications WHERE id = $1 FOR UPDATE`, [appId]);
      const status = rows[0]?.status;
      if (status !== "documents_ready" && status !== "ready_for_submission" && status !== "needs_human_action") {
        throw Object.assign(new Error("Documents can be regenerated once they exist and the application is not mid-step."), { status: 409 });
      }
      await client.query(
        `UPDATE applications SET document_revisions = document_revisions + 1, form_plan = NULL, browser_result = NULL, browser_prep_approved_at = NULL WHERE id = $1`,
        [appId],
      );
      await client.query(`UPDATE document_versions SET qa_status = 'superseded' WHERE application_id = $1 AND qa_status IN ('pending', 'passed')`, [appId]);
      if (status === "ready_for_submission") {
        await transitionApplication(client, { applicationId: appId, to: "needs_human_action", actor: "walid", eventType: "regeneration_requested", details: { note } });
        await transitionApplication(client, { applicationId: appId, to: "generating_documents", actor: "walid", eventType: "regeneration_started" });
        await client.query(`UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = 'Regenerating documents' WHERE application_id = $1 AND status = 'open'`, [appId]);
      } else {
        if (status === "needs_human_action") {
          await client.query(`UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = 'Regenerating documents' WHERE application_id = $1 AND status = 'open'`, [appId]);
        }
        await transitionApplication(client, { applicationId: appId, to: "generating_documents", actor: "walid", eventType: "regeneration_requested", details: { note } });
      }
    });
    orchestrator.nudge(null);
    res.json({ ok: true });
  });

  router.post("/applications/:id/outcome", async (req, res) => {
    const appId = id(req.params.id);
    const { status, note } = z
      .object({ status: z.enum(["employer_responded", "interview_requested", "rejected_by_employer", "offer_received"]), note: z.string().max(1000).default("") })
      .parse(req.body);
    await withTransaction(db, (client) => transitionApplication(client, { applicationId: appId, to: status, actor: "walid", eventType: "outcome_recorded", details: { note } }));
    res.json({ ok: true });
  });

  return router;
}
