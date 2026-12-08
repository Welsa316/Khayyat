import type { Db } from "@ra/database";
import { freshTestDb, insertApplication, insertJobFixture } from "@ra/database/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { submissionLadder } from "./funnel.js";

let db: Db;
afterAll(() => db?.end());

const PREP = ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission"];

async function app(title: string, steps: string[], opts: { test?: boolean; submittedAt?: boolean } = {}) {
  const f = await insertJobFixture(db, { employer: `Employer ${title}`, title });
  const id = await insertApplication(db, f.jobId, f.candidateId);
  if (opts.test) await db.query(`UPDATE applications SET is_test = true WHERE id = $1`, [id]);
  let from = "qualified";
  for (const s of steps) {
    const sent = ["submitting", "submission_unverified", "submitted"].includes(s);
    if (s === "submitted") await db.query(`INSERT INTO submission_evidence (application_id, kind, reference_code) VALUES ($1, 'ats_reference', 'R')`, [id]);
    await db.query(`UPDATE applications SET status = $2, submitted_at = CASE WHEN $3 THEN COALESCE(submitted_at, now()) ELSE submitted_at END WHERE id = $1`, [id, s, sent]);
    await db.query(`INSERT INTO application_events (application_id, event_type, from_status, to_status, actor) VALUES ($1, 'status_changed', $2, $3, 'test')`, [id, from, s]);
    from = s;
  }
  return id;
}

describe("submission ladder", () => {
  beforeAll(async () => {
    db = await freshTestDb();
  });

  it("counts each step from recorded facts and ignores test fixtures", async () => {
    await app("Only prepared", PREP);
    const assisted = await app("Assisted, unconfirmed", [...PREP, "submitting", "submission_unverified"]);
    await db.query(`INSERT INTO authorizations (action, scope, decision, granted_by, application_id) VALUES ('submit_application', $2, 'approved', 'walid', $1)`, [assisted, `application:${assisted}`]);
    await db.query(`INSERT INTO tasks (kind, input, idempotency_key, application_id, status) VALUES ('browser_submission', '{}', 'sub-1', $1, 'failed')`, [assisted]);
    const rejected = await app("Approval rejected", PREP);
    await db.query(`INSERT INTO authorizations (action, scope, decision, granted_by, application_id) VALUES ('submit_application', $2, 'rejected', 'walid', $1)`, [rejected, `application:${rejected}`]);
    await app("Sent by hand and confirmed", [...PREP, "submitting", "submitted"]);
    const fixture = await app("Test fixture", [...PREP, "submitting", "submitted"], { test: true });
    await db.query(`INSERT INTO authorizations (action, scope, decision, granted_by, application_id) VALUES ('submit_application', $2, 'approved', 'walid', $1)`, [fixture, `application:${fixture}`]);
    await app("Still preparing", PREP.slice(0, 3));

    expect(await submissionLadder(db)).toEqual({ prepared: 4, approved: 1, attempted: 1, submitted: 2, confirmed: 1 });
  });
});
