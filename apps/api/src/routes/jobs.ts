import { audit, type Db } from "@ra/database";
import type { ApplicationDto, JobDetailDto, ShortlistItemDto } from "@ra/shared/api-types";
import { Router } from "express";
import { z } from "zod";
import { iso, JOB_LIST_SQL, toJobListItem } from "./mappers.js";

const listQuery = z.object({
  view: z.enum(["inbox", "filtered", "shortlist", "all"]).default("inbox"),
  category: z.string().optional(),
  q: z.string().max(100).optional(),
  active: z.enum(["true", "false", "any"]).default("true"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const VIEW_STATUSES: Record<string, string[] | null> = {
  inbox: ["awaiting_triage", "awaiting_evaluation", "evaluated", "shortlisted", "triage_rejected"],
  filtered: ["prescreen_rejected"],
  shortlist: ["shortlisted"],
  all: null,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toApplication(r: any): ApplicationDto {
  return {
    id: r.id,
    jobId: r.job_id,
    jobTitle: r.title,
    employer: r.employer,
    status: r.status,
    submittedAt: iso(r.submitted_at),
    submittedVia: r.submitted_via,
    notes: r.notes,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    tier: r.tier ?? null,
  };
}

const APPLICATION_SQL = `
  SELECT a.*, j.title, e.name AS employer, ev.tier
    FROM applications a JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = j.employer_id
    LEFT JOIN job_evaluations ev ON ev.job_id = j.id AND ev.is_current`;

const STATUS_FLOW: Record<string, string[]> = {
  preparing: ["ready_for_review", "withdrawn"],
  ready_for_review: ["preparing", "submitted", "withdrawn"],
  submitted: ["interviewing", "rejected", "closed", "withdrawn"],
  interviewing: ["offer", "rejected", "closed", "withdrawn"],
  offer: ["closed"],
  rejected: [],
  withdrawn: [],
  closed: [],
};

export function jobsRouter(db: Db): Router {
  const router = Router();

  router.get("/jobs", async (req, res) => {
    const q = listQuery.parse(req.query);
    const where: string[] = [];
    const params: unknown[] = [];
    const statuses = VIEW_STATUSES[q.view];
    if (statuses) {
      params.push(statuses);
      where.push(`j.pipeline_status = ANY($${params.length}::text[])`);
    }
    if (q.category) {
      params.push(q.category);
      where.push(`j.category_key = $${params.length}`);
    }
    if (q.active !== "any") {
      params.push(q.active === "true");
      where.push(`j.is_active = $${params.length}`);
    }
    if (q.q) {
      params.push(`%${q.q.replace(/[%_]/g, "\\$&")}%`);
      where.push(`(j.title ILIKE $${params.length} OR e.name ILIKE $${params.length})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM jobs j JOIN employers e ON e.id = j.employer_id ${whereSql}`,
      params,
    );
    params.push(q.limit, q.offset);
    const { rows } = await db.query(
      `${JOB_LIST_SQL} ${whereSql}
        ORDER BY CASE j.pipeline_status WHEN 'shortlisted' THEN 0 WHEN 'awaiting_evaluation' THEN 1 WHEN 'awaiting_triage' THEN 2 ELSE 3 END,
                 j.prescreen_score DESC, j.first_seen_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ items: rows.map(toJobListItem), total: total.rows[0]!.n });
  });

  router.get("/shortlist", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT x.*, ev2.model_verdict, ev2.interaction_load, ev2.health_benefits, ev2.stability, ev2.location_eligibility,
              ev2.compensation_assessment, ev2.guard_adjustments, ev2.summary, ev2.rubric_version, ev2.recommended_master_resume,
              ev2.created_at AS evaluated_at,
              (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind = 'missing_information') AS missing_count,
              (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind IN ('gap', 'hard_disqualifier')) AS gap_count,
              (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind = 'confirmed_qualification') AS confirmed_count,
              (SELECT a.status FROM applications a WHERE a.job_id = x.id LIMIT 1) AS application_status
         FROM (${JOB_LIST_SQL} WHERE j.pipeline_status = 'shortlisted' AND j.is_active) x
         JOIN job_evaluations ev2 ON ev2.job_id = x.id AND ev2.is_current
        ORDER BY x.tier, x.fit_score DESC`,
    );
    const items: ShortlistItemDto[] = rows.map((r) => ({
      ...toJobListItem(r),
      evaluation: {
        verdict: r.verdict,
        modelVerdict: r.model_verdict,
        tier: r.tier,
        fitScore: r.fit_score,
        interactionLoad: r.interaction_load,
        healthBenefits: r.health_benefits,
        stability: r.stability,
        locationEligibility: r.location_eligibility,
        compensationAssessment: r.compensation_assessment,
        guardAdjustments: r.guard_adjustments,
        summary: r.summary,
        rubricVersion: r.rubric_version,
        recommendedMasterResume: r.recommended_master_resume,
        createdAt: iso(r.evaluated_at)!,
        missingInfoCount: r.missing_count,
        gapCount: r.gap_count,
        confirmedCount: r.confirmed_count,
      },
      applicationStatus: r.application_status,
    }));
    res.json({ items });
  });

  router.get("/jobs/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const job = (await db.query(`${JOB_LIST_SQL} WHERE j.id = $1`, [id])).rows[0];
    if (!job) {
      res.status(404).json({ error: "Job not found." });
      return;
    }
    const [extra, postings, reqs, triage, evaluation, application] = await Promise.all([
      db.query(`SELECT department, description_text, remote_restrictions FROM jobs WHERE id = $1`, [id]),
      db.query(
        `SELECT s.display_name, s.adapter, p.source_url, p.apply_url, p.first_seen_at, p.last_seen_at, p.is_active
           FROM job_postings p JOIN discovery_sources s ON s.id = p.source_id WHERE p.job_id = $1 ORDER BY p.last_seen_at DESC`,
        [id],
      ),
      db.query(`SELECT kind, text FROM job_requirements WHERE job_id = $1 ORDER BY kind, ordinal`, [id]),
      db.query(
        `SELECT d.decision, d.reason, d.interaction_load, a.display_name, d.created_at
           FROM job_triage_decisions d JOIN agent_configs a ON a.agent_key = d.agent_key
          WHERE d.job_id = $1 ORDER BY d.created_at DESC LIMIT 1`,
        [id],
      ),
      db.query(`SELECT * FROM job_evaluations WHERE job_id = $1 AND is_current`, [id]),
      db.query(`${APPLICATION_SQL} WHERE a.job_id = $1`, [id]),
    ]);
    const ev = evaluation.rows[0];
    const findings = ev
      ? (await db.query(`SELECT kind, requirement, evidence FROM evaluation_findings WHERE evaluation_id = $1 ORDER BY kind, ordinal`, [ev.id])).rows
      : [];
    const requirements = { required: [], preferred: [], knockout: [], responsibility: [], benefit: [] } as JobDetailDto["requirements"];
    for (const r of reqs.rows) requirements[r.kind as keyof typeof requirements]?.push(r.text);
    const t = triage.rows[0];
    const detail: JobDetailDto = {
      ...toJobListItem(job),
      department: extra.rows[0]?.department ?? null,
      description: extra.rows[0]?.description_text ?? null,
      remoteRestrictions: extra.rows[0]?.remote_restrictions ?? null,
      postings: postings.rows.map((p) => ({
        source: p.display_name,
        adapter: p.adapter,
        url: p.source_url,
        applyUrl: p.apply_url,
        firstSeenAt: iso(p.first_seen_at)!,
        lastSeenAt: iso(p.last_seen_at)!,
        isActive: p.is_active,
      })),
      requirements,
      triage: t ? { decision: t.decision, reason: t.reason, interactionLoad: t.interaction_load, agent: t.display_name, createdAt: iso(t.created_at)! } : null,
      evaluation: ev
        ? {
            verdict: ev.verdict,
            modelVerdict: ev.model_verdict,
            tier: ev.tier,
            fitScore: ev.fit_score,
            interactionLoad: ev.interaction_load,
            healthBenefits: ev.health_benefits,
            stability: ev.stability,
            locationEligibility: ev.location_eligibility,
            compensationAssessment: ev.compensation_assessment,
            guardAdjustments: ev.guard_adjustments,
            summary: ev.summary,
            rubricVersion: ev.rubric_version,
            recommendedMasterResume: ev.recommended_master_resume,
            createdAt: iso(ev.created_at)!,
            findings: findings.map((f) => ({ kind: f.kind, requirement: f.requirement, evidence: f.evidence })),
          }
        : null,
      application: application.rows[0] ? toApplication(application.rows[0]) : null,
    };
    res.json(detail);
  });

  router.post("/jobs/:id/dismiss", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { reason } = z.object({ reason: z.string().max(500).default("") }).parse(req.body);
    const { rowCount } = await db.query(`UPDATE jobs SET pipeline_status = 'dismissed' WHERE id = $1`, [id]);
    if (!rowCount) {
      res.status(404).json({ error: "Job not found." });
      return;
    }
    await audit(db, { actorType: "user", action: "job.dismissed", entityType: "job", entityId: id, details: { reason } });
    res.json({ ok: true });
  });

  router.post("/jobs/:id/restore", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.query(
      `UPDATE jobs j SET pipeline_status = CASE
          WHEN ev.verdict IN ('qualified', 'stretch') AND ev.tier IN ('S', 'A', 'B') THEN 'shortlisted'
          WHEN ev.id IS NOT NULL THEN 'evaluated'
          ELSE 'awaiting_triage' END
         FROM jobs j2 LEFT JOIN job_evaluations ev ON ev.job_id = j2.id AND ev.is_current
        WHERE j.id = $1 AND j2.id = j.id AND j.pipeline_status = 'dismissed'`,
      [id],
    );
    await audit(db, { actorType: "user", action: "job.restored", entityType: "job", entityId: id });
    res.json({ ok: true });
  });

  // ---- Applications (Phase 1: human-recorded tracking only; nothing is submitted by the system)
  router.get("/applications", async (_req, res) => {
    const { rows } = await db.query(`${APPLICATION_SQL} ORDER BY a.updated_at DESC`);
    res.json({ items: rows.map(toApplication) });
  });

  router.post("/applications", async (req, res) => {
    const { jobId, notes } = z.object({ jobId: z.string().uuid(), notes: z.string().max(2000).optional() }).parse(req.body);
    const candidate = (await db.query<{ id: string }>(`SELECT id FROM candidates WHERE is_primary`)).rows[0];
    if (!candidate) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    try {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO applications (candidate_id, job_id, notes) VALUES ($1, $2, $3) RETURNING id`,
        [candidate.id, jobId, notes ?? null],
      );
      await db.query(
        `INSERT INTO application_events (application_id, event_type, to_status, actor) VALUES ($1, 'created', 'preparing', 'user')`,
        [rows[0]!.id],
      );
      await audit(db, { actorType: "user", action: "application.created", entityType: "application", entityId: rows[0]!.id, details: { jobId } });
      res.status(201).json({ id: rows[0]!.id });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        res.status(409).json({ error: "An application for this role already exists (same job, or same employer and title)." });
        return;
      }
      throw err;
    }
  });

  router.patch("/applications/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = z
      .object({
        status: z.enum(["preparing", "ready_for_review", "submitted", "interviewing", "offer", "rejected", "withdrawn", "closed"]),
        submittedVia: z.enum(["manual", "browser_assisted", "email"]).optional(),
        notes: z.string().max(2000).optional(),
      })
      .parse(req.body);
    const current = (await db.query<{ status: string }>(`SELECT status FROM applications WHERE id = $1`, [id])).rows[0];
    if (!current) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    if (!STATUS_FLOW[current.status]?.includes(body.status)) {
      res.status(409).json({ error: `Cannot move an application from ${current.status} to ${body.status}.` });
      return;
    }
    await db.query(
      `UPDATE applications SET status = $2, notes = COALESCE($3, notes),
              submitted_at = CASE WHEN $2 = 'submitted' THEN now() ELSE submitted_at END,
              submitted_via = CASE WHEN $2 = 'submitted' THEN COALESCE($4, 'manual') ELSE submitted_via END
        WHERE id = $1`,
      [id, body.status, body.notes ?? null, body.submittedVia ?? null],
    );
    await db.query(
      `INSERT INTO application_events (application_id, event_type, from_status, to_status, actor) VALUES ($1, 'status_changed', $2, $3, 'user')`,
      [id, current.status, body.status],
    );
    await audit(db, { actorType: "user", action: "application.status", entityType: "application", entityId: id, details: { from: current.status, to: body.status } });
    res.json({ ok: true });
  });

  return router;
}
