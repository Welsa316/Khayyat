import { audit, createTask, type Db } from "@ra/database";
import { atsFromUrl, normalizeEmployer } from "@ra/shared";
import { MOCK_JOB } from "@ra/mock-employer";
import type { CommunicationDto, WatchlistItemDto } from "@ra/shared/api-types";
import { Router } from "express";
import { z } from "zod";
import type { Orchestrator } from "../orchestrator/loop.js";
import { primaryCandidateId } from "../orchestrator/context.js";
import { iso } from "./mappers.js";

// The employer watchlist (Walid's edits and recruiters' proposals), inbound
// communications, and the clearly labelled test fixture used by the
// acceptance run.

const SECTORS = ["healthcare", "university", "msp", "software", "engineering", "logistics", "government_contractor", "government", "regional_employer", "remote_friendly", "other"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toWatch(r: any): WatchlistItemDto {
  return {
    id: r.id, employerName: r.employer_name, careersUrl: r.careers_url, website: r.website, sector: r.sector, categoryHints: r.category_hints,
    region: r.region, reason: r.reason, origin: r.origin, suggestedByAgent: r.suggested_by_agent, status: r.status, detectedAdapter: r.detected_adapter,
    detectedBoardToken: r.detected_board_token, discoverySourceId: r.discovery_source_id, lastCheckedAt: iso(r.last_checked_at), checkNote: r.check_note,
    createdAt: iso(r.created_at)!,
  };
}

/** A careers URL becomes a discovery source: a known ATS board, else schema.org markup on the page itself. */
async function sourceFor(db: Db, name: string, careersUrl: string): Promise<{ id: string; adapter: string; token: string }> {
  const ats = atsFromUrl(careersUrl);
  const adapter = ats?.adapter ?? "jsonld";
  const token = ats?.boardToken ?? careersUrl;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO discovery_sources (adapter, board_token, display_name, origin) VALUES ($1, $2, $3, 'watchlist')
     ON CONFLICT (adapter, board_token) DO UPDATE SET enabled = true RETURNING id`,
    [adapter, token, name.slice(0, 200)],
  );
  return { id: rows[0]!.id, adapter, token };
}

export function watchlistRouter(db: Db, orchestrator: Orchestrator): Router {
  const router = Router();

  router.get("/watchlist", async (_req, res) => {
    const { rows } = await db.query(`SELECT * FROM employer_watchlist ORDER BY CASE status WHEN 'proposed' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, employer_name`);
    res.json({ items: rows.map(toWatch) });
  });

  router.post("/watchlist", async (req, res) => {
    const body = z
      .object({
        employerName: z.string().min(2).max(200),
        careersUrl: z.string().url().max(500).refine((u) => u.startsWith("https://"), "Use the https careers page URL").nullable().default(null),
        website: z.string().url().max(500).nullable().default(null),
        sector: z.enum(SECTORS).default("other"),
        region: z.string().max(100).nullable().default(null),
        reason: z.string().max(1000).nullable().default(null),
      })
      .parse(req.body);
    const normalized = normalizeEmployer(body.employerName);
    let source: Awaited<ReturnType<typeof sourceFor>> | null = null;
    if (body.careersUrl) source = await sourceFor(db, body.employerName, body.careersUrl);
    const { rows } = await db.query(
      `INSERT INTO employer_watchlist (employer_name, normalized_name, careers_url, website, sector, region, reason, origin, status,
                                       detected_adapter, detected_board_token, discovery_source_id, check_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual', $8, $9, $10, $11, $12)
       ON CONFLICT (normalized_name) DO UPDATE SET careers_url = COALESCE(EXCLUDED.careers_url, employer_watchlist.careers_url),
         website = COALESCE(EXCLUDED.website, employer_watchlist.website), status = EXCLUDED.status, discovery_source_id = COALESCE(EXCLUDED.discovery_source_id, employer_watchlist.discovery_source_id)
       RETURNING *`,
      [body.employerName, normalized, body.careersUrl, body.website, body.sector, body.region, body.reason, source ? "active" : "proposed",
       source?.adapter ?? null, source?.token ?? null, source?.id ?? null,
       source ? `Watching through ${source.adapter === "jsonld" ? "the careers page's job markup" : `${source.adapter}'s public board`}; the next discovery run checks it.` : "Add a careers URL to start watching."],
    );
    await audit(db, { actorType: "user", action: "watchlist.added", entityType: "employer_watchlist", entityId: rows[0].id, details: { name: body.employerName } });
    res.status(201).json(toWatch(rows[0]));
  });

  router.patch("/watchlist/:id", async (req, res) => {
    const watchId = z.string().uuid().parse(req.params.id);
    const body = z
      .object({ status: z.enum(["active", "paused", "rejected"]).optional(), careersUrl: z.string().url().max(500).nullable().optional(), sector: z.enum(SECTORS).optional(), reason: z.string().max(1000).nullable().optional() })
      .parse(req.body);
    const current = (await db.query(`SELECT * FROM employer_watchlist WHERE id = $1`, [watchId])).rows[0];
    if (!current) {
      res.status(404).json({ error: "Not on the watchlist." });
      return;
    }
    let sourceId: string | null = current.discovery_source_id;
    const url = body.careersUrl !== undefined ? body.careersUrl : current.careers_url;
    if (body.status === "active") {
      if (!url) {
        res.status(400).json({ error: "An employer needs a careers URL to be watched." });
        return;
      }
      sourceId = (await sourceFor(db, current.employer_name, url)).id;
    }
    if (sourceId && (body.status === "paused" || body.status === "rejected")) {
      await db.query(`UPDATE discovery_sources SET enabled = false WHERE id = $1`, [sourceId]);
    }
    const { rows } = await db.query(
      `UPDATE employer_watchlist SET status = COALESCE($2, status), careers_url = $3, sector = COALESCE($4, sector), reason = COALESCE($5, reason),
              discovery_source_id = $6 WHERE id = $1 RETURNING *`,
      [watchId, body.status ?? null, url, body.sector ?? null, body.reason ?? null, sourceId],
    );
    res.json(toWatch(rows[0]));
  });

  // ---- Communications: import a message for classification; agents only ever draft.
  router.get("/communications", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT c.*, j.title AS job_title, e.name AS employer FROM communications c
         LEFT JOIN applications a ON a.id = c.application_id LEFT JOIN jobs j ON j.id = a.job_id LEFT JOIN employers e ON e.id = j.employer_id
        ORDER BY c.occurred_at DESC LIMIT 200`,
    );
    const items: CommunicationDto[] = rows.map((c) => ({
      id: c.id, direction: c.direction, status: c.status, source: c.source, fromAddress: c.from_address, subject: c.subject, body: c.body,
      classification: c.classification, classificationConfidence: c.classification_confidence == null ? null : Number(c.classification_confidence),
      classifiedByModel: c.classified_by_model, suggestedStatus: c.suggested_status, applicationId: c.application_id, jobTitle: c.job_title,
      employer: c.employer, extracted: c.extracted, inReplyToId: c.in_reply_to_id, occurredAt: iso(c.occurred_at)!,
    }));
    res.json({ items });
  });

  router.post("/communications/import", async (req, res) => {
    const body = z
      .object({
        from: z.string().max(300).nullable().default(null),
        subject: z.string().max(500).nullable().default(null),
        body: z.string().min(1).max(50_000),
        receivedAt: z.string().datetime().optional(),
        messageId: z.string().max(500).optional(),
      })
      .parse(req.body);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO communications (channel, direction, status, subject, body, from_address, occurred_at, external_id, source)
       VALUES ('email', 'inbound', 'received', $1, $2, $3, COALESCE($4::timestamptz, now()), $5, 'manual_import')
       ON CONFLICT (external_id) WHERE external_id IS NOT NULL DO NOTHING RETURNING id`,
      [body.subject, body.body, body.from, body.receivedAt ?? null, body.messageId ?? null],
    );
    const commId = rows[0]?.id;
    if (!commId) {
      res.status(409).json({ error: "This message was already imported." });
      return;
    }
    await createTask(db, {
      workflowRunId: null,
      kind: "communication_classification",
      agentKey: "communications_classifier",
      input: { communicationId: commId },
      idempotencyKey: `communication:${commId}`,
      priority: 70,
    });
    res.status(201).json({ id: commId });
  });

  router.patch("/communications/:id", async (req, res) => {
    // Walid edits or archives a draft; nothing here sends email.
    const commId = z.string().uuid().parse(req.params.id);
    const body = z.object({ body: z.string().max(10_000).optional(), status: z.enum(["draft", "archived"]).optional() }).parse(req.body);
    const { rowCount } = await db.query(
      `UPDATE communications SET body = COALESCE($2, body), status = COALESCE($3, status) WHERE id = $1 AND status IN ('draft', 'received', 'archived')`,
      [commId, body.body ?? null, body.status ?? null],
    );
    if (!rowCount) {
      res.status(404).json({ error: "Message not found." });
      return;
    }
    res.json({ ok: true });
  });

  // ---- Test fixture: a clearly labelled application against the local mock employer.
  router.post("/test-fixtures/mock-application", async (req, res) => {
    const { baseUrl } = z.object({ baseUrl: z.string().regex(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/).default("http://localhost:4600") }).parse(req.body ?? {});
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    const employer = (
      await db.query<{ id: string }>(
        `INSERT INTO employers (name, normalized_name, website, careers_url) VALUES ($1, $2, $3, $4)
         ON CONFLICT (normalized_name) DO UPDATE SET website = EXCLUDED.website, careers_url = EXCLUDED.careers_url RETURNING id`,
        [MOCK_JOB.employer, normalizeEmployer(MOCK_JOB.employer), `${baseUrl}/`, `${baseUrl}/careers`],
      )
    ).rows[0]!.id;
    const url = `${baseUrl}/${MOCK_JOB.token}/jobs/${MOCK_JOB.jobId}`;
    // Each withdrawn fixture run leaves its job behind; the next run gets a fresh one.
    const base = `test-fixture|${MOCK_JOB.token}|${MOCK_JOB.jobId}`;
    const generation = (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM applications a JOIN jobs j ON j.id = a.job_id WHERE (j.fingerprint = $1 OR j.fingerprint LIKE $1 || '|%') AND a.status = 'withdrawn'`,
        [base],
      )
    ).rows[0]!.n;
    const job = (
      await db.query<{ id: string }>(
        `INSERT INTO jobs (employer_id, fingerprint, title, normalized_title, location_text, workplace_type, remote_scope, employment_type,
                           category_key, pipeline_status, description_text, salary_min, salary_max, salary_period, salary_currency, application_url, is_test)
         VALUES ($1, $2, $3, lower($3), 'Metairie, LA (Hybrid)', 'hybrid', 'not_remote', 'full_time', 'software_engineering', 'shortlisted',
                 $4, 62000, 72000, 'year', 'USD', $5, true)
         ON CONFLICT (fingerprint) DO UPDATE SET application_url = EXCLUDED.application_url RETURNING id`,
        [employer, generation ? `${base}|${generation}` : base, MOCK_JOB.title, MOCK_JOB.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), url],
      )
    ).rows[0]!.id;
    await db.query(`DELETE FROM job_requirements WHERE job_id = $1`, [job]);
    const reqs: [string, string][] = [
      ["required", "Experience building web applications with JavaScript or TypeScript"],
      ["required", "Working knowledge of SQL"],
      ["required", "Bachelor's degree in computer science or equivalent experience"],
      ["preferred", "Stripe or payments experience"],
      ["preferred", "Docker"],
      ["responsibility", "Build features in Vue 3 and TypeScript"],
      ["responsibility", "Write Express APIs backed by PostgreSQL"],
    ];
    for (const [i, [kind, text]] of reqs.entries()) {
      await db.query(`INSERT INTO job_requirements (job_id, kind, text, ordinal) VALUES ($1, $2, $3, $4)`, [job, kind, text, i]);
    }
    const existing = (await db.query<{ id: string }>(`SELECT id FROM applications WHERE job_id = $1 AND status <> 'withdrawn'`, [job])).rows[0];
    const appId =
      existing?.id ??
      (
        await db.query<{ id: string }>(
          `INSERT INTO applications (candidate_id, job_id, status, routing, qualification_score, application_url, lane, is_test)
           VALUES ($1, $2, 'qualified', 'priority', 90, $3, 'browser', true) RETURNING id`,
          [candidateId, job, url],
        )
      ).rows[0]!.id;
    await audit(db, { actorType: "user", action: "test_fixture.created", entityType: "application", entityId: appId });
    orchestrator.nudge(null);
    res.status(existing ? 200 : 201).json({ applicationId: appId, jobId: job, applicationUrl: url });
  });

  return router;
}
