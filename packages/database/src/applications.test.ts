import { APPLICATION_TRANSITIONS, type ApplicationStatus } from "@ra/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { blockApplication, recordSubmission, resolveHumanAction, transitionApplication, IllegalTransitionError } from "./applications.js";
import { withTransaction, type Db } from "./pool.js";
import { freshTestDb, insertApplication, insertJobFixture } from "./testing.js";

let db: Db;
let appId: string;
let jobId: string;
let candidateId: string;

const move = (to: ApplicationStatus) => withTransaction(db, (c) => transitionApplication(c, { applicationId: appId, to, actor: "test" }));
const status = async (id = appId) => (await db.query(`SELECT status FROM applications WHERE id = $1`, [id])).rows[0].status as string;

async function walkTo(path: ApplicationStatus[]) {
  for (const s of path) await move(s);
}

beforeEach(async () => {
  db?.end();
  db = await freshTestDb();
  ({ jobId, candidateId } = await insertJobFixture(db));
  appId = await insertApplication(db, jobId, candidateId);
});
afterAll(() => db?.end());

describe("application lifecycle", () => {
  it("the database transition table matches the TypeScript one exactly", async () => {
    const { rows } = await db.query<{ from_status: string; to_status: string }>(`SELECT from_status, to_status FROM application_transitions`);
    const fromDb = rows.map((r) => `${r.from_status}>${r.to_status}`).sort();
    const fromTs = Object.entries(APPLICATION_TRANSITIONS).flatMap(([f, tos]) => tos.map((t) => `${f}>${t}`)).sort();
    expect(fromDb).toEqual(fromTs);
  });

  it("walks the happy path and logs every step", async () => {
    await walkTo(["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission"]);
    expect(await status()).toBe("ready_for_submission");
    const events = (await db.query(`SELECT from_status, to_status FROM application_events WHERE application_id = $1 ORDER BY created_at`, [appId])).rows;
    expect(events).toHaveLength(7);
    expect(events[0]).toEqual({ from_status: "qualified", to_status: "researching" });
  });

  it("refuses to skip steps, in code and in the database", async () => {
    await expect(move("ready_for_submission")).rejects.toBeInstanceOf(IllegalTransitionError);
    // A hand-written UPDATE that bypasses the code is stopped by the trigger.
    await expect(db.query(`UPDATE applications SET status = 'ready_for_submission' WHERE id = $1`, [appId])).rejects.toThrow(/illegal application transition/);
    expect(await status()).toBe("qualified");
  });

  it("will not mark an application submitted without verification evidence", async () => {
    await walkTo(["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission", "submitting"]);
    await db.query(`UPDATE applications SET submitted_at = now() WHERE id = $1`, [appId]);
    await expect(db.query(`UPDATE applications SET status = 'submitted' WHERE id = $1`, [appId])).rejects.toThrow(/verification evidence/);
  });

  it("separates clicking Submit from a confirmed submission", async () => {
    await walkTo(["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission"]);
    const unverified = await withTransaction(db, (c) => recordSubmission(c, { applicationId: appId, via: "manual", actor: "walid", evidence: null }));
    expect(unverified).toBe("submission_unverified");
    const verified = await withTransaction(db, (c) =>
      recordSubmission(c, { applicationId: appId, via: "manual", actor: "walid", evidence: { kind: "confirmation_email", referenceCode: "REQ-123", recordedBy: "walid" } }),
    );
    expect(verified).toBe("submitted");
    expect((await db.query(`SELECT count(*)::int AS n FROM submission_evidence WHERE application_id = $1`, [appId])).rows[0].n).toBe(1);
  });

  it("cannot submit the same application twice", async () => {
    await walkTo(["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission"]);
    const evidence = { kind: "ats_reference" as const, referenceCode: "A-1", recordedBy: "test" };
    await withTransaction(db, (c) => recordSubmission(c, { applicationId: appId, via: "mock_ats", actor: "test", evidence }));
    const again = await withTransaction(db, (c) => recordSubmission(c, { applicationId: appId, via: "mock_ats", actor: "test", evidence }));
    expect(again).toBe("submitted");
    expect((await db.query(`SELECT count(*)::int AS n FROM submission_evidence WHERE application_id = $1`, [appId])).rows[0].n).toBe(1);
    // A second application row for the same role is refused by the database.
    await expect(insertApplication(db, jobId, candidateId)).rejects.toMatchObject({ code: "23505" });
  });

  it("blocks one application for a human and resumes it at the named step", async () => {
    await walkTo(["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application"]);
    await withTransaction(db, (c) =>
      blockApplication(c, {
        applicationId: appId,
        kind: "captcha",
        title: "CAPTCHA on the application form",
        detail: "The form shows a CAPTCHA.",
        requiredAction: "Solve the CAPTCHA in the open Chrome window.",
        resumeInstructions: "Mark this done; preparation resumes.",
        resumeToStatus: "preparing_application",
        lastCompletedStep: "resume uploaded",
        actor: "worker",
      }),
    );
    expect(await status()).toBe("needs_human_action");
    const action = (await db.query(`SELECT id, application_url, last_completed_step, resume_to_status FROM human_actions WHERE application_id = $1`, [appId])).rows[0];
    expect(action).toMatchObject({ last_completed_step: "resume uploaded", resume_to_status: "preparing_application" });

    const resumed = await withTransaction(db, (c) => resolveHumanAction(c, action.id, { verb: "resolve", note: "solved", actor: "walid" }));
    expect(resumed).toEqual({ resumedApplicationId: appId, resumedTo: "preparing_application" });
    expect(await status()).toBe("preparing_application");
  });

  it("dismissing an action does not resume the application", async () => {
    await move("researching");
    await withTransaction(db, (c) =>
      blockApplication(c, {
        applicationId: appId, kind: "unknown_question", title: "Unknown question", detail: "d", requiredAction: "Answer it",
        resumeInstructions: "r", resumeToStatus: "researching", lastCompletedStep: "research", actor: "worker",
      }),
    );
    const id = (await db.query(`SELECT id FROM human_actions WHERE application_id = $1`, [appId])).rows[0].id;
    await withTransaction(db, (c) => resolveHumanAction(c, id, { verb: "dismiss", note: null, actor: "walid" }));
    expect(await status()).toBe("needs_human_action");
  });
});
