import { claimTask, completeTask, failTask, resolveHumanAction, withTransaction, type Db } from "@ra/database";
import { freshTestDb, insertWorker } from "@ra/database/testing";
import { SYNTHETIC_PREFS, SYNTHETIC_TRUTH } from "@ra/document-engine/fixtures";
import type { ExecutionReport, ResumeContent, TaskKind } from "@ra/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { editFact } from "../candidate/facts.js";
import { importCandidateDocuments } from "../candidate/import.js";
import { applyTaskResult, validateTaskOutput } from "./apply-results.js";
import { hydrateTaskInput } from "./hydrate.js";
import { advancePipeline, openNewApplications, reconcilePipeline } from "./pipeline.js";
import { syncAgentConfigs } from "./sync-agents.js";

const TZ = "America/Chicago";
let db: Db;
let workerId: string;

const execution = (model: string | null = "claude-sonnet-5-5"): ExecutionReport => ({
  executor: model ? "agent" : "deterministic", modelRequested: model, modelsUsed: model ? [model] : [], authSource: model ? "none" : null, sessionId: null,
  startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), durationMs: 1, numTurns: 1, inputTokens: 1, outputTokens: 1,
  cacheReadTokens: 0, cacheCreationTokens: 0, notionalCostUsd: 0, exitCode: 0, resultExcerpt: null,
});

/** Claim the next task of a kind and complete it through the real validators and writers. */
async function finish(kind: TaskKind, output: unknown | ((input: any) => unknown)) {
  const task = await claimTask(db, { workerId, kinds: [kind], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: TZ });
  expect(task, `expected a claimable ${kind} task`).not.toBeNull();
  // The worker sees the hydrated input, exactly as the claim route builds it.
  const out = typeof output === "function" ? (output as (i: unknown) => unknown)(await hydrateTaskInput(db, kind, task!.input, TZ)) : output;
  const valid = validateTaskOutput(kind, out);
  await completeTask(db, { taskId: task!.id, leaseToken: task!.lease_token, execution: execution(), output: valid, apply: (ctx) => applyTaskResult(ctx, valid) });
  return task!;
}

async function failForGood(kind: TaskKind, applicationId: string) {
  for (let i = 0; i < 3; i++) {
    await db.query(`UPDATE tasks SET not_before = now() WHERE application_id = $1 AND kind = $2`, [applicationId, kind]);
    const task = await claimTask(db, { workerId, kinds: [kind], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: TZ });
    expect(task?.application_id).toBe(applicationId);
    await failTask(db, { taskId: task!.id, leaseToken: task!.lease_token, execution: execution(), failureKind: "failed", message: "employer site unreachable", retryAt: null, limitScope: null });
  }
}

const status = async (id: string) => (await db.query(`SELECT status FROM applications WHERE id = $1`, [id])).rows[0].status as string;
const tick = () => advancePipeline(db, TZ);

let jobCounter = 0;
async function seedQualifiedJob(opts: { employer?: string; title?: string; score?: number; routing?: string; verdict?: string } = {}): Promise<string> {
  jobCounter += 1;
  const employer = opts.employer ?? `Acme ${jobCounter}`;
  const employerId = (await db.query(`INSERT INTO employers (name, normalized_name) VALUES ($1, lower($1)) ON CONFLICT (normalized_name) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [employer])).rows[0].id;
  const jobId = (
    await db.query(
      `INSERT INTO jobs (employer_id, fingerprint, title, normalized_title, location_text, category_key, pipeline_status, description_text)
       VALUES ($1, $2, $3, lower($3), 'Remote - US', 'software_engineering', 'shortlisted', 'Build web features in Vue and Express.') RETURNING id`,
      [employerId, `fp-${jobCounter}-${Math.random()}`, opts.title ?? "Software Engineer I"],
    )
  ).rows[0].id;
  const runId = (await db.query(`INSERT INTO workflow_runs (workflow_kind, trigger, idempotency_key, max_tasks, status, stage) VALUES ('daily_discovery', 'manual', $1, 10, 'succeeded', 'done') RETURNING id`, [`seed-${jobCounter}-${Math.random()}`])).rows[0].id;
  const taskId = (await db.query(`INSERT INTO tasks (workflow_run_id, kind, agent_key, input, idempotency_key, status) VALUES ($1, 'eligibility_evaluation', 'eligibility_auditor', '{}', $2, 'succeeded') RETURNING id`, [runId, `seed-eval-${jobCounter}-${Math.random()}`])).rows[0].id;
  const candidateId = (await db.query(`SELECT id FROM candidates WHERE is_primary`)).rows[0].id;
  await db.query(
    `INSERT INTO job_evaluations (job_id, candidate_id, task_id, rubric_version, category_key, verdict, model_verdict, tier, fit_score, interaction_load,
                                  health_benefits, stability, location_eligibility, compensation_assessment, summary, qualification_score, routing)
     VALUES ($1, $2, $3, 't', 'software_engineering', $4, $4, 'A', 80, 'low', 'confirmed', 'good', 'us_remote', 'meets_floor', 'Fits.', $5, $6)`,
    [jobId, candidateId, taskId, opts.verdict ?? "qualified", opts.score ?? 88, opts.routing ?? "priority"],
  );
  return jobId;
}

const appFor = async (jobId: string) => (await db.query(`SELECT id FROM applications WHERE job_id = $1`, [jobId])).rows[0]?.id as string | undefined;

const goodResume: ResumeContent = {
  strategy: "Software master resume.",
  summary: null,
  skills: [{ label: "Stack", items: ["Vue 3", "Express", "PostgreSQL"], factKeys: ["project.widget_tracker.stack"] }],
  experience: [
    {
      organization: "Independent (paid client work)", role: "Freelance Developer", location: null, dates: "2025 to Present", factKeys: ["employment.freelance"],
      bullets: [{ text: "Built a widget tracker for a paying client.", factKeys: ["project.widget_tracker.claim.1"] }],
    },
  ],
  projects: [],
  education: [{ institution: "Example University", degree: "B.S. Computer Science", location: null, dates: "May 2026", details: [], factKeys: ["education.degree"] }],
  omitted: [],
};
const extracted = `Jane Example\nSpringfield, IL | (555) 000-0000 | jane@example.test\nEDUCATION\nExample University\nEXPERIENCE\nIndependent (paid client work)\nBuilt a widget tracker for a paying client.\nSKILLS\nVue 3, Express, PostgreSQL\n${"Coursework and projects. ".repeat(20)}`;
const rendered = { html: "<html></html>", pdfBase64: Buffer.from("%PDF-1.4 test").toString("base64"), extractedText: extracted, pageCount: 1 };
const research = {
  research: {
    summary: "Builds software.", industry: "Software", sizeEstimate: null, legitimacy: "verified", legitimacySignals: ["Own careers site"], stabilitySignals: [],
    benefitsNotes: null, applicationProcessNotes: null, talkingPoints: ["Clinic scheduling"], redFlags: [], sourcesUsed: [{ url: "https://acme.test", title: null }, { url: "https://invented.test", title: null }],
  },
  pagesFetched: [{ url: "https://acme.test", ok: true, note: null }],
};
const noLetter = { content: { needed: false, reason: "Posting does not ask for one.", letter: null }, rendered: null };
const qaPass = { deterministicFindings: [], review: { verdict: "pass", findings: [], summary: "Clean." }, reviewerModel: "claude-opus-5-5" };
const qaFail = { deterministicFindings: [], review: { verdict: "fail", findings: [{ check: "faithfulness", severity: "blocker", document: "resume", location: "bullet 1", issue: "Adds a metric.", fix: "Remove it." }], summary: "No." }, reviewerModel: "claude-opus-5-5" };
const readyPlan = {
  plan: {
    adapter: "greenhouse", applicationUrl: "https://boards.greenhouse.io/acme/jobs/1", inspected: true, inspectionNote: "ok", blockers: [],
    fields: [{ id: "first_name", label: "First Name", type: "text", required: true, options: [], answerSource: "fact", value: "Jane", factKeys: ["contact.name"], status: "ready", note: null }],
  },
  drafted: 0,
};

async function toDocumentsReady(jobId: string): Promise<string> {
  await tick();
  const id = (await appFor(jobId))!;
  await finish("employer_research", research);
  await tick();
  await finish("resume_generation", { content: goodResume, rendered });
  await tick();
  await finish("cover_letter_generation", noLetter);
  await tick();
  await finish("document_qa", qaPass);
  return id;
}

beforeEach(async () => {
  db?.end();
  db = await freshTestDb();
  workerId = await insertWorker(db);
  await syncAgentConfigs(db);
  await importCandidateDocuments(db, [
    { kind: "career_truth", label: "CAREER-TRUTH", path: "/t", content: SYNTHETIC_TRUTH },
    { kind: "application_preferences", label: "APPLICATION-PREFERENCES", path: "/p", content: SYNTHETIC_PREFS },
  ]);
});
afterAll(() => db?.end());

describe("application production line", () => {
  it("takes a qualified job through research, documents and QA to ready-for-submission", async () => {
    const jobId = await seedQualifiedJob();
    const id = await toDocumentsReady(jobId);
    expect(await status(id)).toBe("documents_ready");

    // Research sources the worker did not fetch are dropped.
    const r = (await db.query(`SELECT sources, legitimacy FROM employer_research`)).rows[0];
    expect(r.sources).toEqual([{ url: "https://acme.test", title: null }]);
    // The resume is a versioned, QA-passed document with a stored PDF and the profile version it used.
    const doc = (await db.query(`SELECT version, qa_status, producing_agent, model_used, profile_version_id, page_count FROM document_versions WHERE application_id = $1`, [id])).rows[0];
    expect(doc).toMatchObject({ version: 1, qa_status: "passed", producing_agent: "resume_architect", model_used: "claude-sonnet-5-5", page_count: 1 });
    expect(doc.profile_version_id).not.toBeNull();
    expect((await db.query(`SELECT format FROM document_files ORDER BY format`)).rows.map((x) => x.format)).toEqual(["html", "pdf"]);

    await tick(); // documents_ready → queued → preparing (inspection queued)
    expect(await status(id)).toBe("preparing_application");
    await finish("application_preparation", readyPlan);
    await tick();
    expect(await status(id)).toBe("ready_for_submission");
    const action = (await db.query(`SELECT kind, application_url, document_ids, resume_instructions FROM human_actions WHERE application_id = $1 AND status = 'open'`, [id])).rows[0];
    expect(action.kind).toBe("final_submission_approval");
    expect(action.document_ids).toHaveLength(1);
    // Nothing in the pipeline submits: the application waits for Walid.
    expect((await db.query(`SELECT submitted_at FROM applications WHERE id = $1`, [id])).rows[0].submitted_at).toBeNull();
  });

  it("revises a package that fails QA, and stops after the revision budget", async () => {
    await db.query(`UPDATE system_settings SET value = '1' WHERE key = 'max_document_revisions'`);
    const jobId = await seedQualifiedJob();
    await tick();
    const id = (await appFor(jobId))!;
    await finish("employer_research", research);
    await tick();
    await finish("resume_generation", { content: goodResume, rendered });
    await tick();
    await finish("cover_letter_generation", noLetter);
    await tick();
    await finish("document_qa", qaFail);
    expect(await status(id)).toBe("generating_documents"); // revision 1
    await tick();
    const revision = await finish("resume_generation", (input: { revisionFeedback: string[] }) => {
      expect(input.revisionFeedback.join()).toMatch(/Adds a metric/);
      return { content: goodResume, rendered };
    });
    expect(revision).toBeTruthy();
    await tick();
    await finish("cover_letter_generation", noLetter);
    await tick();
    await finish("document_qa", qaFail);
    expect(await status(id)).toBe("needs_human_action");
    expect((await db.query(`SELECT kind FROM human_actions WHERE application_id = $1 AND status = 'open'`, [id])).rows[0].kind).toBe("document_qa_failed");
    expect((await db.query(`SELECT qa_status FROM document_versions WHERE application_id = $1 ORDER BY version`, [id])).rows.map((x) => x.qa_status)).toEqual(["superseded", "failed"]);
    // Bounded: no new generation task appears however often the pipeline ticks.
    await tick();
    await tick();
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE application_id = $1 AND kind = 'resume_generation'`, [id])).rows[0].n).toBe(2);
  });

  it("re-checks QA itself: a worker's pass cannot clear a fabricated claim", async () => {
    const jobId = await seedQualifiedJob();
    await tick();
    const id = (await appFor(jobId))!;
    await finish("employer_research", research);
    await tick();
    const fabricated: ResumeContent = {
      ...goodResume,
      experience: [{ ...goodResume.experience[0]!, bullets: [{ text: "Led a team of eight engineers.", factKeys: ["project.widget_tracker.claim.42"] }] }],
    };
    await finish("resume_generation", { content: fabricated, rendered });
    await tick();
    await finish("cover_letter_generation", noLetter);
    await tick();
    await finish("document_qa", qaPass); // the worker claims everything passed
    const review = (await db.query(`SELECT verdict, deterministic_findings FROM document_qa_reviews WHERE application_id = $1`, [id])).rows[0];
    expect(review.verdict).toBe("failed");
    expect(review.deterministic_findings.map((f: { check: string }) => f.check)).toContain("fact_citation");
    expect(await status(id)).toBe("generating_documents");
  });

  it("never lets a worker auto-answer a sensitive question", async () => {
    const jobId = await seedQualifiedJob();
    const id = await toDocumentsReady(jobId);
    await tick();
    const plan = structuredClone(readyPlan);
    plan.plan.fields.push({ id: "q9", label: "What is your desired hourly rate?", type: "text", required: true, options: [], answerSource: "drafted", value: "$30", factKeys: ["contact.name"], status: "drafted", note: null });
    await finish("application_preparation", plan);
    const stored = (await db.query(`SELECT form_plan FROM applications WHERE id = $1`, [id])).rows[0].form_plan;
    expect(stored.fields.find((f: { id: string }) => f.id === "q9")).toMatchObject({ status: "sensitive", value: null });
    await tick();
    expect(await status(id)).toBe("needs_human_action");
  });

  it("never reopens a role that was once submitted, even after withdrawal", async () => {
    const jobId = await seedQualifiedJob({ employer: "Initech", title: "Software Engineer I" });
    await tick();
    const id = (await appFor(jobId))!;
    await db.query(`INSERT INTO submission_evidence (application_id, kind, reference_code) VALUES ($1, 'ats_reference', 'X')`, [id]);
    for (const s of ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission", "submitting"]) {
      await db.query(`UPDATE applications SET status = $2 WHERE id = $1`, [id, s]);
    }
    await db.query(`UPDATE applications SET status = 'submitted', submitted_at = now() WHERE id = $1`, [id]);
    await db.query(`UPDATE applications SET status = 'withdrawn' WHERE id = $1`, [id]);
    const repost = await seedQualifiedJob({ employer: "Initech", title: "Software Engineer I" });
    expect(await openNewApplications(db, TZ)).toBe(0);
    expect(await appFor(repost)).toBeUndefined();
  });

  it("sends a ready package back to generation when a fact it cites changes", async () => {
    const jobId = await seedQualifiedJob();
    const id = await toDocumentsReady(jobId);
    const candidateId = (await db.query(`SELECT id FROM candidates WHERE is_primary`)).rows[0].id;
    await editFact(db, candidateId, "project.widget_tracker.claim.1", { status: "unverified" }, "walid");
    expect(await status(id)).toBe("generating_documents");
    expect((await db.query(`SELECT qa_status FROM document_versions WHERE application_id = $1`, [id])).rows.map((r) => r.qa_status)).toEqual(["superseded"]);
  });

  it("isolates a failed application: others keep moving", async () => {
    const jobA = await seedQualifiedJob({ score: 95 });
    const jobB = await seedQualifiedJob({ score: 90 });
    await tick();
    const a = (await appFor(jobA))!;
    const b = (await appFor(jobB))!;
    await failForGood("employer_research", a);
    await tick();
    expect(await status(a)).toBe("failed");
    expect((await db.query(`SELECT resume_to_status FROM human_actions WHERE application_id = $1 AND kind = 'task_failed'`, [a])).rows[0].resume_to_status).toBe("researching");
    await finish("employer_research", research);
    expect(await status(b)).toBe("generating_documents");
  });

  it("pauses one application on a CAPTCHA and resumes it after Walid acts", async () => {
    const jobId = await seedQualifiedJob();
    const id = await toDocumentsReady(jobId);
    await db.query(`UPDATE applications SET browser_prep_approved_at = now() WHERE id = $1`, [id]);
    await tick();
    await finish("application_preparation", readyPlan);
    await tick();
    expect(await status(id)).toBe("preparing_application");
    await finish("browser_preparation", {
      outcome: "blocked", finalUrl: "https://x", filled: [], skipped: [], uploaded: [], blocker: { kind: "captcha", detail: "CAPTCHA shown" },
      lastCompletedStep: "opened the application page", submitButtonFound: false, screenshotPngBase64: null,
    });
    expect(await status(id)).toBe("needs_human_action");
    const action = (await db.query(`SELECT id, kind, last_completed_step, resume_to_status FROM human_actions WHERE application_id = $1 AND status = 'open'`, [id])).rows[0];
    expect(action).toMatchObject({ kind: "captcha", last_completed_step: "opened the application page", resume_to_status: "preparing_application" });

    await withTransaction(db, (c) => resolveHumanAction(c, action.id, { verb: "resolve", note: "solved it", actor: "walid" }));
    expect(await status(id)).toBe("preparing_application");
    await tick();
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE application_id = $1 AND kind = 'browser_preparation'`, [id])).rows[0].n).toBe(2);
    await finish("browser_preparation", {
      outcome: "prepared", finalUrl: "https://x", filled: [{ fieldId: "first_name", label: "First Name" }], skipped: [], uploaded: [{ fieldId: "resume", file: "r.pdf" }],
      blocker: null, lastCompletedStep: "filled 1 field(s); stopped before Submit", submitButtonFound: true, screenshotPngBase64: null,
    });
    expect(await status(id)).toBe("ready_for_submission");
  });

  it("opens applications within the daily cap, best score first, and never twice for a role", async () => {
    await db.query(`UPDATE system_settings SET value = '2' WHERE key = 'max_new_applications_per_day'`);
    const low = await seedQualifiedJob({ score: 72, routing: "secondary" });
    const high = await seedQualifiedJob({ score: 93 });
    const mid = await seedQualifiedJob({ score: 86 });
    await seedQualifiedJob({ score: 40, routing: "archive" });
    await seedQualifiedJob({ score: 91, routing: "rejected", verdict: "not_qualified" });
    expect(await openNewApplications(db, TZ)).toBe(2);
    expect(await appFor(high)).toBeDefined();
    expect(await appFor(mid)).toBeDefined();
    expect(await appFor(low)).toBeUndefined();
    expect(await openNewApplications(db, TZ)).toBe(0); // cap reached; nothing duplicated
    expect((await db.query(`SELECT count(*)::int AS n FROM applications`)).rows[0].n).toBe(2);
  });

  it("withdraws applications whose posting closed, closing their tasks and actions", async () => {
    const jobId = await seedQualifiedJob();
    await tick();
    const id = (await appFor(jobId))!;
    await db.query(`UPDATE jobs SET is_active = false WHERE id = $1`, [jobId]);
    expect(await reconcilePipeline(db)).toEqual({ withdrawn: 1 });
    expect(await status(id)).toBe("withdrawn");
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE application_id = $1 AND status IN ('queued','deferred')`, [id])).rows[0].n).toBe(0);
  });
});

describe("communications classification", () => {
  async function submittedApplication(): Promise<string> {
    const jobId = await seedQualifiedJob({ employer: "Globex" });
    const id = await toDocumentsReady(jobId);
    await tick();
    await finish("application_preparation", readyPlan);
    await tick();
    await db.query(`INSERT INTO submission_evidence (application_id, kind, reference_code) VALUES ($1, 'confirmation_email', 'R-1')`, [id]);
    await db.query(`UPDATE applications SET status = 'submitting' WHERE id = $1`, [id]);
    await db.query(`UPDATE applications SET status = 'submitted', submitted_at = now() WHERE id = $1`, [id]);
    return id;
  }

  async function classify(communicationBody: string, output: (applicationId: string) => object, applicationId: string) {
    const commId = (await db.query(`INSERT INTO communications (channel, direction, status, subject, body, from_address) VALUES ('email', 'inbound', 'received', 'Re: your application', $1, 'jobs@globex.test') RETURNING id`, [communicationBody])).rows[0].id;
    await db.query(`INSERT INTO tasks (kind, agent_key, input, idempotency_key) VALUES ('communication_classification', 'communications_classifier', $1, $2)`, [JSON.stringify({ communicationId: commId }), `c-${commId}`]);
    await finish("communication_classification", output(applicationId));
    return commId;
  }

  it("moves a submitted application to interview_requested on a confident invitation, and only drafts the reply", async () => {
    const id = await submittedApplication();
    const commId = await classify("We'd like to interview you Tuesday.", (appId) => ({
      classification: "interview_invitation", confidence: 0.93, applicationId: appId, matchReason: "Globex, same role",
      extracted: { proposedTimes: ["Tuesday 10am"], requestedItems: [], contactName: "Sam", deadline: null },
      followUpDraft: { subject: "Re: interview", body: "Thank you. [your availability]" },
    }), id);
    expect(await status(id)).toBe("interview_requested");
    const draft = (await db.query(`SELECT status, source, direction FROM communications WHERE in_reply_to_id = $1`, [commId])).rows[0];
    expect(draft).toEqual({ status: "draft", source: "agent_draft", direction: "outbound" });
    // The database refuses to mark an agent draft as sent.
    await expect(db.query(`UPDATE communications SET status = 'sent' WHERE in_reply_to_id = $1`, [commId])).rejects.toMatchObject({ code: "23514" });
  });

  it("asks Walid instead of changing status when the match is not confident", async () => {
    const id = await submittedApplication();
    await classify("Unfortunately we went another way.", (appId) => ({
      classification: "rejection", confidence: 0.55, applicationId: appId, matchReason: "Possibly Globex",
      extracted: { proposedTimes: [], requestedItems: [], contactName: null, deadline: null }, followUpDraft: null,
    }), id);
    expect(await status(id)).toBe("submitted");
    expect((await db.query(`SELECT kind FROM human_actions WHERE application_id = $1 AND status = 'open' AND kind = 'communication_review'`, [id])).rows).toHaveLength(1);
  });
});
