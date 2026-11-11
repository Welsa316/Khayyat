import { audit, type Db } from "@ra/database";
import type { JobDetailDto, ShortlistItemDto } from "@ra/shared/api-types";
import { Router } from "express";
import { z } from "zod";
import { APPLICATION_SQL, iso, JOB_LIST_SQL, toApplication, toEvaluation, toJobListItem } from "./mappers.js";

const listQuery = z.object({
  view: z.enum(["inbox", "filtered", "shortlist", "all"]).default("inbox"),
  category: z.string().optional(),
  q: z.string().max(100).optional(),
  active: z.enum(["true", "false", "any"]).default("true"),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  /** Minimum annualized pay (hourly figures x 2,080); jobs without pay are kept unless payListed=true. */
  minPay: z.coerce.number().int().min(0).max(1_000_000).optional(),
  payListed: z.enum(["true", "false"]).optional(),
  location: z.string().max(80).optional(),
  remote: z.enum(["remote", "hybrid", "onsite"]).optional(),
  source: z.string().max(40).optional(),
  freshDays: z.coerce.number().int().min(1).max(120).optional(),
  application: z.enum(["none", "any", "active", "submitted", "blocked"]).optional(),
  includeTests: z.enum(["true", "false"]).default("false"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const VIEW_STATUSES: Record<string, string[] | null> = {
  inbox: ["awaiting_triage", "awaiting_evaluation", "evaluated", "shortlisted", "triage_rejected"],
  filtered: ["prescreen_rejected"],
  shortlist: ["shortlisted"],
  all: null,
};

const escapeLike = (text: string) => text.replace(/[%_\\]/g, (c) => `\\${c}`);

const APPLICATION_FILTERS: Record<string, string> = {
  none: `NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)`,
  any: `EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)`,
  active: `EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.status IN ('qualified','researching','generating_documents','qa_pending','documents_ready','queued_for_application','preparing_application','ready_for_submission'))`,
  submitted: `EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.submitted_at IS NOT NULL)`,
  blocked: `EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.status IN ('needs_human_action','failed'))`,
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
    if (q.minScore != null) {
      params.push(q.minScore);
      where.push(`EXISTS (SELECT 1 FROM job_evaluations x WHERE x.job_id = j.id AND x.is_current AND x.qualification_score >= $${params.length})`);
    }
    if (q.minPay != null) {
      params.push(q.minPay);
      const annual = `CASE j.salary_period WHEN 'hour' THEN COALESCE(j.salary_max, j.salary_min) * 2080 WHEN 'week' THEN COALESCE(j.salary_max, j.salary_min) * 52
                        WHEN 'month' THEN COALESCE(j.salary_max, j.salary_min) * 12 ELSE COALESCE(j.salary_max, j.salary_min) END`;
      where.push(q.payListed === "true" ? `(${annual}) >= $${params.length}` : `((${annual}) >= $${params.length} OR (j.salary_min IS NULL AND j.salary_max IS NULL))`);
    } else if (q.payListed === "true") {
      where.push(`(j.salary_min IS NOT NULL OR j.salary_max IS NOT NULL)`);
    }
    if (q.location) {
      params.push(`%${escapeLike(q.location)}%`);
      where.push(`j.location_text ILIKE $${params.length}`);
    }
    if (q.remote) {
      params.push(q.remote);
      where.push(`j.workplace_type = $${params.length}`);
    }
    if (q.source) {
      params.push(q.source);
      where.push(`EXISTS (SELECT 1 FROM job_postings jp JOIN discovery_sources ds ON ds.id = jp.source_id WHERE jp.job_id = j.id AND ds.adapter = $${params.length})`);
    }
    if (q.freshDays) {
      params.push(q.freshDays);
      where.push(`COALESCE(j.posted_at, j.first_seen_at) > now() - make_interval(days => $${params.length})`);
    }
    if (q.application) where.push(APPLICATION_FILTERS[q.application]!);
    if (q.includeTests !== "true") where.push(`NOT j.is_test`);
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM jobs j JOIN employers e ON e.id = j.employer_id ${whereSql}`,
      params,
    );
    params.push(q.limit, q.offset);
    const { rows } = await db.query(
      `${JOB_LIST_SQL} ${whereSql}
        ORDER BY CASE j.pipeline_status WHEN 'shortlisted' THEN 0 WHEN 'awaiting_evaluation' THEN 1 WHEN 'awaiting_triage' THEN 2 ELSE 3 END,
                 ev.qualification_score DESC NULLS LAST, j.prescreen_score DESC, j.first_seen_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ items: rows.map(toJobListItem), total: total.rows[0]!.n });
  });

  router.get("/shortlist", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT x.*, ev2.model_verdict, ev2.interaction_load, ev2.health_benefits, ev2.stability, ev2.location_eligibility,
              ev2.compensation_assessment, ev2.guard_adjustments, ev2.summary, ev2.rubric_version, ev2.recommended_master_resume,
              ev2.created_at AS evaluated_at, ev2.score_breakdown, ev2.requirement_assessments, ev2.employer_legitimacy, ev2.credibility,
              (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind = 'missing_information') AS missing_count,
              (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind IN ('gap', 'hard_disqualifier')) AS gap_count,
              (SELECT count(*)::int FROM evaluation_findings f WHERE f.evaluation_id = ev2.id AND f.kind = 'confirmed_qualification') AS confirmed_count,
              (SELECT a.status FROM applications a WHERE a.job_id = x.id LIMIT 1) AS application_status
         FROM (${JOB_LIST_SQL} WHERE j.pipeline_status = 'shortlisted' AND j.is_active AND NOT j.is_test) x
         JOIN job_evaluations ev2 ON ev2.job_id = x.id AND ev2.is_current
        ORDER BY x.qualification_score DESC NULLS LAST, x.tier, x.fit_score DESC`,
    );
    const items: ShortlistItemDto[] = rows.map((r) => ({
      ...toJobListItem(r),
      evaluation: (() => {
        const { findings: _none, ...ev } = toEvaluation({ ...r, created_at: r.evaluated_at }, []);
        return { ...ev, missingInfoCount: r.missing_count, gapCount: r.gap_count, confirmedCount: r.confirmed_count };
      })(),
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
      evaluation: ev ? toEvaluation(ev, findings.map((f) => ({ kind: f.kind, requirement: f.requirement, evidence: f.evidence }))) : null,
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
          WHEN ev.verdict IN ('qualified', 'stretch') AND ev.routing IN ('priority', 'secondary') THEN 'shortlisted'
          WHEN ev.id IS NOT NULL THEN 'evaluated'
          ELSE 'awaiting_triage' END
         FROM jobs j2 LEFT JOIN job_evaluations ev ON ev.job_id = j2.id AND ev.is_current
        WHERE j.id = $1 AND j2.id = j.id AND j.pipeline_status = 'dismissed'`,
      [id],
    );
    await audit(db, { actorType: "user", action: "job.restored", entityType: "job", entityId: id });
    res.json({ ok: true });
  });

  return router;
}
