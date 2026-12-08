import type { Queryable } from "@ra/database";
import type { SubmissionLadderDto } from "@ra/shared";

// Where real applications stand on the way to a confirmed submission. Each
// step is a fact recorded in the database, not an inferred status, and test
// fixtures never count. Steps are counted independently: an application Walid
// submits by hand is "submitted" without an approval or an automated attempt.

const REAL = `NOT a.is_test`;

export const LADDER_SQL = {
  /** Documents passed QA and the package reached "ready to submit" at least once. */
  prepared: `SELECT count(*)::int AS n FROM applications a WHERE ${REAL} AND (a.submitted_at IS NOT NULL
               OR EXISTS (SELECT 1 FROM application_events ev WHERE ev.application_id = a.id AND ev.to_status = 'ready_for_submission'))`,
  /** Walid approved this specific submission (append-only authorization log). */
  approved: `SELECT count(DISTINCT a.id)::int AS n FROM applications a JOIN authorizations z ON z.application_id = a.id
              WHERE ${REAL} AND z.action = 'submit_application' AND z.decision = 'approved'`,
  /** An automated or assisted submission was started (Submit may or may not have been clicked). */
  attempted: `SELECT count(*)::int AS n FROM applications a WHERE ${REAL} AND (
                EXISTS (SELECT 1 FROM tasks t WHERE t.application_id = a.id AND t.kind = 'browser_submission')
                OR EXISTS (SELECT 1 FROM application_events ev WHERE ev.application_id = a.id AND ev.event_type = 'submission_started'))`,
  /** Recorded as sent, by any route, including ones not yet confirmed. */
  submitted: `SELECT count(*)::int AS n FROM applications a WHERE ${REAL} AND a.submitted_at IS NOT NULL`,
  /** Confirmed by evidence: a confirmation page, email or Walid's recorded proof. */
  confirmed: `SELECT count(*)::int AS n FROM applications a WHERE ${REAL}
                AND a.status IN ('submitted', 'employer_responded', 'interview_requested', 'rejected_by_employer', 'offer_received')`,
} as const;

export async function submissionLadder(db: Queryable): Promise<SubmissionLadderDto> {
  const n = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]?.n ?? 0;
  return {
    prepared: await n(LADDER_SQL.prepared),
    approved: await n(LADDER_SQL.approved),
    attempted: await n(LADDER_SQL.attempted),
    submitted: await n(LADDER_SQL.submitted),
    confirmed: await n(LADDER_SQL.confirmed),
  };
}
