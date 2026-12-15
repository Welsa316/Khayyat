import type { Queryable } from "@ra/database";
import { prescreenRejectionReason, REJECTION_REASONS, triageRejectionReason, type RejectionReason } from "@ra/job-scoring";
import { ACTION_GROUPS, type FunnelAnalyticsDto, type ReasonCountDto, type SubmissionLadderDto } from "@ra/shared";

// Where real applications stand on the way to a confirmed submission. Each
// step is a fact recorded in the database, not an inferred status, and test
// fixtures never count. Steps are counted independently: an application Walid
// submits by hand is "submitted" without an approval or an automated attempt.

/** Each ladder step as a condition on applications `a`. */
const LADDER_WHERE = {
  /** Documents passed QA and the package reached "ready to submit" at least once. */
  prepared: `(a.submitted_at IS NOT NULL
               OR EXISTS (SELECT 1 FROM application_events ev WHERE ev.application_id = a.id AND ev.to_status = 'ready_for_submission'))`,
  /** Walid approved this specific submission (append-only authorization log). */
  approved: `EXISTS (SELECT 1 FROM authorizations z WHERE z.application_id = a.id AND z.action = 'submit_application' AND z.decision = 'approved')`,
  /** An automated or assisted submission was started (Submit may or may not have been clicked). */
  attempted: `(EXISTS (SELECT 1 FROM tasks t WHERE t.application_id = a.id AND t.kind = 'browser_submission')
                OR EXISTS (SELECT 1 FROM application_events ev WHERE ev.application_id = a.id AND ev.event_type = 'submission_started'))`,
  /** Recorded as sent, by any route, including ones not yet confirmed. */
  submitted: `a.submitted_at IS NOT NULL`,
  /** Confirmed by evidence: a confirmation page, email or Walid's recorded proof. */
  confirmed: `a.status IN ('submitted', 'employer_responded', 'interview_requested', 'rejected_by_employer', 'offer_received')`,
} as const;

/** The employer replied in any substantive way (including a rejection). */
const RESPONDED = `(a.status IN ('employer_responded', 'interview_requested', 'rejected_by_employer', 'offer_received')
  OR EXISTS (SELECT 1 FROM communications m WHERE m.application_id = a.id AND m.direction = 'inbound'
               AND m.classification IN ('interview_invitation', 'positive_response', 'rejection', 'information_request')))`;
const INTERVIEWED = `(a.status IN ('interview_requested', 'offer_received')
  OR EXISTS (SELECT 1 FROM communications m WHERE m.application_id = a.id AND m.direction = 'inbound' AND m.classification = 'interview_invitation'))`;

export async function submissionLadder(db: Queryable): Promise<SubmissionLadderDto> {
  const { rows } = await db.query<SubmissionLadderDto>(
    `SELECT ${Object.entries(LADDER_WHERE).map(([k, w]) => `count(*) FILTER (WHERE ${w})::int AS ${k}`).join(", ")}
       FROM applications a WHERE NOT a.is_test`,
  );
  return rows[0]!;
}

// ---------------------------------------------------------------------------
// Cohort funnel: the real jobs first seen in the window, followed through
// every stage. Each stage is a subset of the one before, and the jobs that
// left at each stage are accounted for by reason or as still pending.
// ---------------------------------------------------------------------------

const AUDIT_OUTCOMES: Record<string, string> = {
  not_qualified: "Not qualified",
  excluded: "Excluded by your rules",
  below_shortlist: "Scored below the shortlist",
  needs_research: "Needs research",
  unscored: "Audited before scoring existed",
};

function tally<K extends string>(keys: K[], labels: Record<K, string>): ReasonCountDto[] {
  const counts = new Map<K, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([key, n]) => ({ key, label: labels[key], n })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

const COHORT = `WITH c AS (SELECT * FROM jobs j WHERE NOT j.is_test AND ($1::int IS NULL OR j.first_seen_at > now() - make_interval(days => $1))),
    latest_triage AS (SELECT DISTINCT ON (t.job_id) t.job_id, t.decision, t.reason FROM job_triage_decisions t JOIN c ON c.id = t.job_id ORDER BY t.job_id, t.created_at DESC),
    audit AS (SELECT ev.job_id, ev.verdict, ev.routing FROM job_evaluations ev JOIN c ON c.id = ev.job_id WHERE ev.is_current),
    apps AS (SELECT a.* FROM applications a JOIN c ON c.id = a.job_id WHERE NOT a.is_test),
    shortlisted AS (SELECT a.job_id FROM audit a JOIN latest_triage t USING (job_id) WHERE t.decision = 'advance' AND a.routing IN ('priority', 'secondary')),
    audited AS (SELECT a.job_id FROM audit a JOIN latest_triage t USING (job_id) WHERE t.decision = 'advance')`;

/** The same cohort and stage definitions, split by category and by source. */
export async function cohortBreakdown(db: Queryable, days: number | null) {
  const byCategory = (await db.query<{ category: string; in_scope: number; evaluated: number; shortlisted: number }>(
    `${COHORT}
     SELECT k.label AS category,
            count(c.id) FILTER (WHERE c.pipeline_status <> 'prescreen_rejected')::int AS in_scope,
            count(au.job_id)::int AS evaluated, count(sl.job_id)::int AS shortlisted
       FROM job_categories k LEFT JOIN c ON c.category_key = k.key
       LEFT JOIN audited au ON au.job_id = c.id LEFT JOIN shortlisted sl ON sl.job_id = c.id
      GROUP BY k.label, k.sort_order ORDER BY k.sort_order`,
    [days],
  )).rows.map((r) => ({ category: r.category, inScope: r.in_scope, evaluated: r.evaluated, shortlisted: r.shortlisted }));
  const bySource = (await db.query<{ source: string; in_scope: number; shortlisted: number }>(
    `${COHORT}
     SELECT s.display_name AS source,
            count(DISTINCT c.id) FILTER (WHERE c.pipeline_status <> 'prescreen_rejected')::int AS in_scope,
            count(DISTINCT sl.job_id)::int AS shortlisted
       FROM discovery_sources s JOIN job_postings p ON p.source_id = s.id JOIN c ON c.id = p.job_id
       LEFT JOIN shortlisted sl ON sl.job_id = c.id
      GROUP BY s.display_name HAVING count(DISTINCT c.id) FILTER (WHERE c.pipeline_status <> 'prescreen_rejected') > 0
      ORDER BY shortlisted DESC, in_scope DESC LIMIT 15`,
    [days],
  )).rows.map((r) => ({ source: r.source, inScope: r.in_scope, shortlisted: r.shortlisted }));
  return { byCategory, bySource };
}

export async function funnelAnalytics(db: Queryable, days: number | null): Promise<FunnelAnalyticsDto> {
  const cohort = COHORT;
  const q = async <T extends Record<string, unknown>>(sql: string) => (await db.query<T>(`${cohort} ${sql}`, [days])).rows;

  const [counts] = await q<Record<string, number>>(`SELECT
      (SELECT count(*) FROM c)::int AS discovered,
      (SELECT count(*) FROM c WHERE pipeline_status <> 'prescreen_rejected')::int AS in_scope,
      (SELECT count(*) FROM latest_triage)::int AS triaged,
      (SELECT count(*) FROM latest_triage WHERE decision = 'advance')::int AS advanced,
      (SELECT count(*) FROM audited)::int AS audited,
      (SELECT count(*) FROM shortlisted)::int AS shortlisted,
      (SELECT count(*) FROM apps)::int AS applications,
      ${Object.entries(LADDER_WHERE).map(([k, w]) => `(SELECT count(*) FROM apps a WHERE ${w})::int AS ${k}`).join(",\n      ")},
      (SELECT count(*) FROM apps a WHERE ${LADDER_WHERE.confirmed} AND ${RESPONDED})::int AS responded,
      (SELECT count(*) FROM apps a WHERE ${LADDER_WHERE.confirmed} AND ${INTERVIEWED})::int AS interviews`);
  const n = (k: string) => counts?.[k] ?? 0;

  // Listings observed in the window: new roles versus ones already known.
  const [listings] = (await db.query<{ postings: number; jobs: number; known: number }>(
    `SELECT count(*)::int AS postings, count(DISTINCT p.job_id)::int AS jobs,
            count(DISTINCT p.job_id) FILTER (WHERE $1::int IS NOT NULL AND j.first_seen_at <= now() - make_interval(days => $1))::int AS known
       FROM job_postings p JOIN jobs j ON j.id = p.job_id
      WHERE NOT j.is_test AND ($1::int IS NULL OR p.last_seen_at > now() - make_interval(days => $1))`,
    [days],
  )).rows;

  const prescreen = await q<{ reasons: string[] }>(`SELECT prescreen_reasons AS reasons FROM c WHERE pipeline_status = 'prescreen_rejected'`);
  const triage = await q<{ reason: string }>(`SELECT reason FROM latest_triage WHERE decision = 'reject'`);
  const audits = await q<{ verdict: string; routing: string | null }>(
    `SELECT a.verdict, a.routing FROM audit a JOIN latest_triage t USING (job_id) WHERE t.decision = 'advance' AND a.routing IS DISTINCT FROM 'priority' AND a.routing IS DISTINCT FROM 'secondary'`,
  );
  const auditOutcome = (r: { verdict: string; routing: string | null }): string =>
    r.verdict === "not_qualified" || r.verdict === "excluded" ? r.verdict
    : r.verdict === "needs_research" ? "needs_research"
    : r.routing === null ? "unscored"
    : "below_shortlist";

  // Decisions waiting on Walid right now (not limited to the cohort).
  const open = (await db.query<{ kind: string; n: number }>(
    `SELECT h.kind, count(*)::int AS n FROM human_actions h
      WHERE h.status = 'open' AND (h.deferred_until IS NULL OR h.deferred_until <= now())
        AND NOT EXISTS (SELECT 1 FROM applications ta WHERE ta.id = h.application_id AND ta.is_test)
      GROUP BY h.kind`,
  )).rows;
  const groupOf = (kind: string) => Object.entries(ACTION_GROUPS).find(([, kinds]) => (kinds as string[]).includes(kind))?.[0] ?? "Other";
  const byGroup = new Map<string, number>();
  for (const r of open) byGroup.set(groupOf(r.kind), (byGroup.get(groupOf(r.kind)) ?? 0) + r.n);

  return {
    days,
    listings: { postingsSeen: listings?.postings ?? 0, uniqueJobs: listings?.jobs ?? 0, newJobs: n("discovered"), previouslyKnown: days === null ? null : listings?.known ?? 0 },
    stages: {
      discovered: n("discovered"), inScope: n("in_scope"), triaged: n("triaged"), advanced: n("advanced"), audited: n("audited"), shortlisted: n("shortlisted"),
      applications: n("applications"), prepared: n("prepared"), approved: n("approved"), attempted: n("attempted"), submitted: n("submitted"),
      confirmed: n("confirmed"), responded: n("responded"), interviews: n("interviews"),
    },
    pending: { awaitingTriage: n("in_scope") - n("triaged"), awaitingAudit: n("advanced") - n("audited") },
    rejections: {
      prescreen: tally(prescreen.map((r) => prescreenRejectionReason(r.reasons)), REJECTION_REASONS as Record<RejectionReason, string>),
      triage: tally(triage.map((r) => triageRejectionReason(r.reason)), REJECTION_REASONS as Record<RejectionReason, string>),
      audit: tally(audits.map(auditOutcome), AUDIT_OUTCOMES),
    },
    awaitingYou: {
      total: [...byGroup.values()].reduce((a, b) => a + b, 0),
      byGroup: [...byGroup].map(([group, count]) => ({ group, n: count })).sort((a, b) => b.n - a.n),
    },
  };
}
