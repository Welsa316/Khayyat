import type { Db } from "@ra/database";
import { freshTestDb, insertApplication, insertJobFixture, insertRun } from "@ra/database/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cohortBreakdown, funnelAnalytics, submissionLadder } from "./funnel.js";
import { syncAgentConfigs } from "./sync-agents.js";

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

describe("cohort funnel", () => {
  let task: string;
  beforeAll(async () => {
    db?.end();
    db = await freshTestDb();
    await syncAgentConfigs(db);
    const run = await insertRun(db);
    task = (await db.query(`INSERT INTO tasks (workflow_run_id, kind, input, idempotency_key, status) VALUES ($1, 'recruiter_triage', '{}', 'tri', 'succeeded') RETURNING id`, [run])).rows[0].id;
  });

  async function job(name: string, opts: { prescreen?: string[]; daysAgo?: number; test?: boolean } = {}) {
    const f = await insertJobFixture(db, { employer: name, title: `${name} Engineer` });
    await db.query(
      `UPDATE jobs SET first_seen_at = now() - make_interval(days => $2), is_test = $3,
              pipeline_status = CASE WHEN $4::text[] IS NULL THEN pipeline_status ELSE 'prescreen_rejected' END, prescreen_reasons = COALESCE($4, prescreen_reasons)
        WHERE id = $1`,
      [f.jobId, opts.daysAgo ?? 1, opts.test ?? false, opts.prescreen ?? null],
    );
    const source = (await db.query(`INSERT INTO discovery_sources (adapter, board_token, display_name) VALUES ('greenhouse', $1, $1) RETURNING id`, [name.toLowerCase()])).rows[0].id;
    await db.query(`INSERT INTO job_postings (job_id, source_id, source_job_id, source_url, content_hash, last_seen_at) VALUES ($1, $2, '1', 'https://x.test', 'h', now())`, [f.jobId, source]);
    return f;
  }
  const triage = (jobId: string, decision: "advance" | "reject", reason: string, taskId = task) =>
    db.query(`INSERT INTO job_triage_decisions (job_id, task_id, agent_key, decision, reason) VALUES ($1, $2, 'recruiter_software_engineering', $3, $4)`, [jobId, taskId, decision, reason]);
  const audit = (f: { jobId: string; candidateId: string }, verdict: string, routing: string | null) =>
    db.query(
      `INSERT INTO job_evaluations (job_id, candidate_id, task_id, rubric_version, category_key, verdict, model_verdict, fit_score, interaction_load,
                                    health_benefits, stability, location_eligibility, compensation_assessment, summary, routing)
       VALUES ($1, $2, $3, 'v1', 'software_engineering', $4, $4, 70, 'low', 'confirmed', 'good', 'us_remote', 'meets_floor', 's', $5)`,
      [f.jobId, f.candidateId, task, verdict, routing],
    );
  async function confirmedApp(f: { jobId: string; candidateId: string }, reply: string) {
    const id = await insertApplication(db, f.jobId, f.candidateId);
    await db.query(`INSERT INTO submission_evidence (application_id, kind, reference_code) VALUES ($1, 'ats_reference', 'R')`, [id]);
    for (const s of [...PREP, "submitting", "submitted"]) {
      await db.query(`UPDATE applications SET status = $2, submitted_at = CASE WHEN $2 IN ('submitting', 'submitted') THEN COALESCE(submitted_at, now()) END WHERE id = $1`, [id, s]);
    }
    await db.query(`INSERT INTO communications (application_id, channel, direction, status, classification) VALUES ($1, 'email', 'inbound', 'received', $2)`, [id, reply]);
  }

  it("follows every new real job to where it stopped and says why", async () => {
    await job("Abroad", { prescreen: ["outside the US", "category software_engineering (matched \"software\")"] });
    await job("Staff", { prescreen: ["level/scope excluded for software_engineering (\"staff\")"] });
    await job("Untriaged");
    await triage((await job("Veteran")).jobId, "reject", "Requires 5+ years of professional experience.");
    await triage((await job("Unaudited")).jobId, "advance", "fits");
    const nq = await job("Unqualified");
    await triage(nq.jobId, "advance", "fits");
    await audit(nq, "not_qualified", "rejected");
    const old = await job("Legacy");
    await triage(old.jobId, "advance", "fits");
    await audit(old, "qualified", null);
    const sec = await job("Secondary");
    await triage(sec.jobId, "advance", "fits");
    await audit(sec, "qualified", "secondary");
    await confirmedApp(sec, "rejection");
    const pri = await job("Priority");
    await triage(pri.jobId, "advance", "fits");
    await audit(pri, "qualified", "priority");
    await confirmedApp(pri, "interview_invitation");
    const testApp = await insertApplication(db, nq.jobId, nq.candidateId);
    await db.query(`UPDATE applications SET is_test = true WHERE id = $1`, [testApp]);
    // Audited once, then re-triaged and rejected: it left at triage, not at the audit.
    const re = await job("Reconsidered");
    await triage(re.jobId, "advance", "fits");
    await audit(re, "qualified", "secondary");
    await db.query(`UPDATE job_triage_decisions SET created_at = now() - interval '1 hour' WHERE job_id = $1`, [re.jobId]);
    const retriage = (await db.query(`INSERT INTO tasks (workflow_run_id, kind, input, idempotency_key, status) SELECT workflow_run_id, kind, input, 'tri-2', 'succeeded' FROM tasks WHERE id = $1 RETURNING id`, [task])).rows[0].id;
    await triage(re.jobId, "reject", "Requires an active TS/SCI clearance.", retriage);
    // Outside the cohort: first seen long ago (but still listed), and a test fixture.
    await triage((await job("Known", { daysAgo: 100 })).jobId, "reject", "Requires 5+ years.");
    await job("Fixture", { test: true });

    const f = await funnelAnalytics(db, 30);
    expect(f.stages).toEqual({
      discovered: 10, inScope: 8, triaged: 7, advanced: 5, audited: 4, shortlisted: 2,
      applications: 2, prepared: 2, approved: 0, attempted: 0, submitted: 2, confirmed: 2, responded: 2, interviews: 1,
    });
    expect(f.listings).toEqual({ postingsSeen: 11, uniqueJobs: 11, newJobs: 10, previouslyKnown: 1 });
    expect(f.pending).toEqual({ awaitingTriage: 1, awaitingAudit: 1 });
    expect(f.rejections.prescreen.map((r) => [r.key, r.n])).toEqual([["location", 1], ["seniority", 1]]);
    expect(f.rejections.triage.map((r) => [r.key, r.n])).toEqual([["clearance", 1], ["seniority", 1]]);
    expect(f.rejections.audit.map((r) => [r.key, r.n]).sort()).toEqual([["not_qualified", 1], ["unscored", 1]]);
    // Every in-scope job is accounted for exactly once.
    const left = (rs: { n: number }[]) => rs.reduce((a, r) => a + r.n, 0);
    expect(f.pending.awaitingTriage + left(f.rejections.triage) + f.pending.awaitingAudit + left(f.rejections.audit) + f.stages.shortlisted).toBe(f.stages.inScope);
    expect(f.stages.discovered - f.stages.inScope).toBe(left(f.rejections.prescreen));

    // The category and source tables use the same cohort and definitions.
    const { byCategory, bySource } = await cohortBreakdown(db, 30);
    expect(byCategory.find((r) => r.category === "Software engineering")).toEqual({ category: "Software engineering", inScope: 8, evaluated: 4, shortlisted: 2 });
    expect(bySource.filter((r) => r.shortlisted).map((r) => r.source).sort()).toEqual(["priority", "secondary"]);
    expect(bySource.map((r) => r.source)).not.toContain("known");

    await db.query(`INSERT INTO human_actions (kind, title, detail, dedupe_key) VALUES ('system_health', 't', 'd', 'h1'), ('agent_proposal', 't', 'd', 'h2'), ('task_failed', 't', 'd', 'h3')`);
    await db.query(`INSERT INTO human_actions (kind, title, detail, dedupe_key, deferred_until) VALUES ('task_failed', 't', 'd', 'h4', now() + interval '1 day')`);
    await db.query(`INSERT INTO human_actions (kind, title, detail, dedupe_key, status) VALUES ('task_failed', 't', 'd', 'h5', 'resolved')`);
    expect((await funnelAnalytics(db, 30)).awaitingYou).toEqual({ total: 3, byGroup: [{ group: "Failed automation", n: 2 }, { group: "Agent proposals", n: 1 }] });

    const all = await funnelAnalytics(db, null);
    expect(all.stages.discovered).toBe(11);
    expect(all.listings.previouslyKnown).toBeNull();
  });
});
