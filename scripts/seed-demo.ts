// Local UI verification only: fills a *_demo database with applications in
// every lifecycle state so each dashboard view can be checked. Every seeded
// employer is a labelled demo record; nothing here touches production.
//
//   DATABASE_URL=postgresql://localhost:5432/recruitment_agency_demo npx tsx scripts/seed-demo.ts

import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPool, runMigrations } from "@ra/database";
import { importCandidateDocuments } from "../apps/api/src/candidate/import.js";
import { syncAgentConfigs } from "../apps/api/src/orchestrator/sync-agents.js";

const url = process.env.DATABASE_URL ?? "";
if (!/_demo\b/.test(url)) {
  console.error("Refusing: DATABASE_URL must point at a database whose name ends in _demo.");
  process.exit(1);
}
const db = createPool(url, { max: 4 });
await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await runMigrations(db, path.resolve("migrations"));
await syncAgentConfigs(db);

const src = path.join(os.homedir(), "Documents/JobSearch");
await importCandidateDocuments(db, [
  { kind: "career_truth", label: "WALID-CAREER-SOURCE-OF-TRUTH", path: "truth", content: await readFile(path.join(src, "_source-of-truth/WALID-CAREER-SOURCE-OF-TRUTH.md"), "utf8") },
  { kind: "application_preferences", label: "APPLICATION-PREFERENCES", path: "prefs", content: await readFile(path.join(src, "APPLICATION-PREFERENCES.md"), "utf8") },
]);
const candidateId = (await db.query(`SELECT id FROM candidates WHERE is_primary`)).rows[0].id;
const worker = (await db.query(`INSERT INTO workers (name, token_hash, hostname, last_heartbeat_at, claude_cli_version, claude_auth_method) VALUES ('walid-mac', 'demo', 'demo-mac', now(), '2.1.316', 'oauth_token') RETURNING id`)).rows[0].id;
const run = (await db.query(`INSERT INTO workflow_runs (workflow_kind, trigger, idempotency_key, max_tasks, status, stage, finished_at) VALUES ('daily_discovery', 'manual', 'demo-run', 100, 'succeeded', 'done', now()) RETURNING id`)).rows[0].id;
const source = (await db.query(`INSERT INTO discovery_sources (adapter, board_token, display_name, last_status, last_fetched_at, fetch_count, success_count, last_success_at) VALUES ('greenhouse', 'demo-board', 'Demo Board', 'ok', now(), 12, 11, now()) RETURNING id`)).rows[0].id;

const STATES: [string, string, number, string][] = [
  ["Demo Health Systems", "Application Support Analyst", 91, "qualified"],
  ["Demo Logistics", "Operations Analyst", 88, "researching"],
  ["Demo Software Co", "Junior Full-Stack Developer", 93, "generating_documents"],
  ["Demo University", "IT Support Specialist", 84, "qa_pending"],
  ["Demo MSP", "Help Desk Technician", 79, "preparing_application"],
  ["Demo Clinics", "Implementation Specialist", 86, "needs_human_action"],
  ["Demo Payments", "Frontend Developer", 90, "ready_for_submission"],
  ["Demo Freight", "Business Systems Analyst", 74, "failed"],
  ["Demo Engineering", "Web Developer", 87, "submitted"],
  ["Demo Bank", "Technical Support Associate", 72, "interview_requested"],
  ["Demo Insurance", "Systems Support Analyst", 83, "submission_unverified"],
];
const PATHS: Record<string, string[]> = {
  qualified: [],
  researching: ["researching"],
  generating_documents: ["researching", "generating_documents"],
  qa_pending: ["researching", "generating_documents", "qa_pending"],
  preparing_application: ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application"],
  needs_human_action: ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "needs_human_action"],
  ready_for_submission: ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission"],
  failed: ["researching", "failed"],
  submitted: ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission", "submitting", "submitted"],
  submission_unverified: ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission", "submitting", "submission_unverified"],
  interview_requested: ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission", "submitting", "submitted", "interview_requested"],
};

const appIds: Record<string, { app: string; job: string; employer: string; title: string }> = {};
for (const [i, [employer, title, score, state]] of STATES.entries()) {
  const emp = (await db.query(`INSERT INTO employers (name, normalized_name) VALUES ($1, lower($1)) RETURNING id`, [employer])).rows[0].id;
  const job = (
    await db.query(
      `INSERT INTO jobs (employer_id, fingerprint, title, normalized_title, location_text, workplace_type, remote_scope, employment_type, category_key,
                         pipeline_status, description_text, salary_min, salary_max, salary_period, posted_at, technologies, education_required, experience_years_required)
       VALUES ($1, $2, $3, lower($3), 'Metairie, LA', 'hybrid', 'not_remote', 'full_time', 'software_engineering', 'shortlisted',
               'Demo posting used to verify the dashboard layout.', 55000, 70000, 'year', now() - interval '3 days', ARRAY['Vue','PostgreSQL'], 'Bachelor''s degree', 1)
       RETURNING id`,
      [emp, `demo-${i}`, title],
    )
  ).rows[0].id;
  await db.query(`INSERT INTO job_postings (job_id, source_id, source_job_id, source_url, first_seen_at, last_seen_at, is_active, content_hash) VALUES ($1, $2, $3, $4, now(), now(), true, 'x')`, [job, source, `demo-${i}`, `https://boards.greenhouse.io/demo-board/jobs/${i}`]);
  const task = (await db.query(`INSERT INTO tasks (workflow_run_id, kind, agent_key, input, idempotency_key, status) VALUES ($1, 'eligibility_evaluation', 'eligibility_auditor', '{}', $2, 'succeeded') RETURNING id`, [run, `demo-eval-${i}`])).rows[0].id;
  const breakdown = {
    components: [
      { key: "hardQualifications", label: "Hard qualifications", points: 21.7, max: 25, reasons: ["3 of 4 mandatory requirements confirmed", "1 partially or transferably met"] },
      { key: "skillAlignment", label: "Skill alignment", points: 16, max: 20, reasons: ["80% of weighted requirements supported by the truth file"] },
      { key: "location", label: "Location eligibility", points: 20, max: 20, reasons: ["Within the commute area"] },
      { key: "compensation", label: "Compensation", points: 20, max: 20, reasons: ["$70,000/yr meets the $60,000 target"] },
      { key: "opportunityQuality", label: "Opportunity quality", points: 12.5, max: 15, reasons: ["stability good", "health benefits confirmed", "posted 3 day(s) ago"] },
    ],
    flags: [],
  };
  const ev = (
    await db.query(
      `INSERT INTO job_evaluations (job_id, candidate_id, task_id, rubric_version, category_key, verdict, model_verdict, tier, fit_score, interaction_load, health_benefits,
                                    stability, location_eligibility, compensation_assessment, summary, qualification_score, routing, score_breakdown, requirement_assessments,
                                    employer_legitimacy, credibility)
       VALUES ($1, $2, $3, 'demo', 'software_engineering', 'qualified', 'qualified', 'A', $4, 'low', 'confirmed', 'good', 'local', 'meets_floor',
               'Demo evaluation.', $4, $5, $6, $7, 'verified', 'Demo credibility note.') RETURNING id`,
      [job, candidateId, task, score, score >= 85 ? "priority" : "secondary", JSON.stringify(breakdown),
       JSON.stringify([{ requirement: "JavaScript", kind: "mandatory", status: "confirmed", evidence: "Client work" }, { requirement: "Kubernetes", kind: "preferred", status: "not_met", evidence: "Not in the truth file" }])],
    )
  ).rows[0].id;
  const app = (
    await db.query(
      `INSERT INTO applications (candidate_id, job_id, status, evaluation_id, routing, qualification_score, application_url, lane)
       VALUES ($1, $2, 'qualified', $3, $4, $5, $6, 'browser') RETURNING id`,
      [candidateId, job, ev, score >= 85 ? "priority" : "secondary", score, `https://boards.greenhouse.io/demo-board/jobs/${i}`],
    )
  ).rows[0].id;
  for (const step of PATHS[state]!) {
    if (step === "submitted") {
      await db.query(`UPDATE applications SET submitted_at = now(), submitted_via = 'manual' WHERE id = $1`, [app]);
      await db.query(`INSERT INTO submission_evidence (application_id, kind, reference_code, notes) VALUES ($1, 'confirmation_email', 'DEMO-REF', 'Demo evidence')`, [app]);
    }
    if (step === "submission_unverified") await db.query(`UPDATE applications SET submitted_at = now() - interval '5 hours', submitted_via = 'browser_assisted' WHERE id = $1`, [app]);
    await db.query(`UPDATE applications SET status = $2 WHERE id = $1`, [app, step]);
    await db.query(`INSERT INTO application_events (application_id, event_type, to_status, actor) VALUES ($1, 'status_changed', $2, 'pipeline')`, [app, step]);
  }
  appIds[state] = { app, job, employer, title };
  if (["preparing_application", "needs_human_action", "ready_for_submission", "submitted", "interview_requested", "qa_pending", "submission_unverified"].includes(state)) {
    const doc = (
      await db.query(
        `INSERT INTO document_versions (candidate_id, job_id, application_id, kind, label, version, content_md, content_sha256, origin, producing_agent, model_used, qa_status, page_count, structured_content)
         VALUES ($1, $2, $3, 'tailored_resume', 'tailored_resume', 1, 'Demo resume', $4, 'agent_generated', 'resume_architect', 'claude-opus-5-5', $5, 1, '{}') RETURNING id`,
        [candidateId, job, app, `demo-${i}`, state === "qa_pending" ? "pending" : "passed"],
      )
    ).rows[0].id;
    await db.query(`INSERT INTO document_files (document_version_id, format, mime, bytes, sha256, size_bytes) VALUES ($1, 'pdf', 'application/pdf', $2, 'x', 13)`, [doc, Buffer.from("%PDF-1.4 demo")]);
    if (state !== "qa_pending") {
      await db.query(
        `INSERT INTO document_qa_reviews (application_id, revision, verdict, deterministic_findings, model_findings, reviewer_model, document_ids) VALUES ($1, 0, 'passed', '[]', $2, 'claude-opus-5-5', $3)`,
        [app, JSON.stringify([{ check: "style", severity: "minor", document: "resume", location: "Summary", issue: "Demo minor finding.", fix: "Demo fix." }]), [doc]],
      );
    }
    if (state === "needs_human_action") {
      await db.query(
        `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, application_id, application_url, last_completed_step, required_action, resume_instructions, resume_to_status, document_ids)
         VALUES ('captcha', 'CAPTCHA on the application form', 'The demo form shows a CAPTCHA.', 'high', $1, $2, $3, $4, 'filled 6 field(s)', 'Solve the CAPTCHA in the agency Chrome window.', 'Mark this done; preparation resumes.', 'preparing_application', $5)`,
        [`demo-${i}`, job, app, `https://boards.greenhouse.io/demo-board/jobs/${i}`, [doc]],
      );
    }
    if (state === "ready_for_submission") {
      await db.query(
        `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, application_id, application_url, last_completed_step, required_action, resume_instructions, document_ids)
         VALUES ('final_submission_approval', $1, 'The QA-passed documents and answer plan are ready.', 'high', $2, $3, $4, $5, 'answer plan ready', 'Submit it yourself, then record the confirmation.', 'Recording the submission with evidence marks it submitted.', $6)`,
        [`Ready to submit: ${title} at ${employer}`, `demo-ready-${i}`, job, app, `https://boards.greenhouse.io/demo-board/jobs/${i}`, [doc]],
      );
      await db.query(
        `UPDATE applications SET form_plan = $2 WHERE id = $1`,
        [app, JSON.stringify({
          adapter: "greenhouse", applicationUrl: `https://boards.greenhouse.io/demo-board/jobs/${i}`, inspected: true, inspectionNote: "Inspected 6 field(s).", blockers: [],
          fields: [
            { id: "first_name", label: "First Name", type: "text", required: true, options: [], answerSource: "fact", value: "Walid", factKeys: ["contact.name"], status: "ready", note: null },
            { id: "resume", label: "Resume/CV", type: "file", required: true, options: [], answerSource: "document", value: "Resume.pdf", factKeys: [], status: "ready", note: null },
            { id: "question_9", label: "Why this role?", type: "textarea", required: true, options: [], answerSource: "drafted", value: "Demo drafted answer.", factKeys: ["employment.freelance"], status: "drafted", note: "Drafted from facts" },
            { id: "question_10", label: "What are your salary expectations?", type: "text", required: false, options: [], answerSource: "human", value: null, factKeys: [], status: "sensitive", note: "Only Walid answers this." },
          ],
        })],
      );
    }
  }
  if (state === "failed") {
    await db.query(`UPDATE applications SET last_error = 'Demo: employer site unreachable', failure_count = 1 WHERE id = $1`, [app]);
    await db.query(
      `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, application_id, required_action, resume_instructions, resume_to_status)
       VALUES ('task_failed', 'employer research failed', 'Demo failure.', 'normal', $1, $2, $3, 'Retry or withdraw.', 'Marking this done restarts research.', 'researching')`,
      [`demo-f-${i}`, job, app],
    );
  }
  if (["researching", "generating_documents"].includes(state) || state === "qa_pending") {
    await db.query(
      `INSERT INTO employer_research (employer_id, summary, industry, legitimacy, legitimacy_signals, stability_signals, talking_points, red_flags, sources, model_used, expires_at)
       VALUES ($1, 'Demo employer brief.', 'Demo industry', 'verified', ARRAY['Own careers site'], ARRAY['Permanent roles'], ARRAY['Demo talking point'], '{}', '[{"url":"https://example.com","title":"Demo"}]', 'claude-sonnet-5-5', now() + interval '30 days')`,
      [emp],
    );
  }
}
await db.query(
  `INSERT INTO communications (channel, direction, status, subject, body, from_address, source, classification, classification_confidence, classified_by_model)
   VALUES ('email', 'inbound', 'received', 'Interview: Technical Support Associate', 'Demo message: we would like to schedule an interview.', 'recruiting@demobank.example', 'manual_import', 'interview_invitation', 0.92, 'claude-haiku-5-5')`,
);
await db.query(`INSERT INTO employer_watchlist (employer_name, normalized_name, careers_url, sector, origin, suggested_by_agent, status, check_note) VALUES ('Demo Regional Hospital', 'demo regional hospital', 'https://example.com/careers', 'healthcare', 'recruiter_suggested', 'recruiter_it_support', 'proposed', 'No public job board could be verified; kept as a proposal for review.')`);

// ---- Phase 3 (autonomy) demo rows
const unverified = appIds.submission_unverified!;
await db.query(
  `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, application_id, application_url, required_action)
   VALUES ('submission_verification', $1, 'Submit was clicked but no confirmation was recognized. The agency will not retry. A confirmation email, when it arrives, verifies it automatically.', 'high', $2, $3, $4, 'https://boards.greenhouse.io/demo-board/jobs/10',
           'Check your email or the employer''s portal. Record the confirmation, or mark it as not received.')`,
  [`Check whether this went through: ${unverified.title} at ${unverified.employer}`, `verify_submission:${unverified.app}`, unverified.job, unverified.app],
);
const interview = appIds.interview_requested!;
await db.query(
  `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, application_id, required_action, deadline_at)
   VALUES ('interview_scheduling', $1, 'Demo: the recruiter offered Tuesday 10:00 or Wednesday 14:00 and asked for a reply by tomorrow.', 'high', 'demo-interview', $2, $3,
           'Reply to the recruiter with the time that suits you.', now() + interval '18 hours')`,
  [`Pick an interview time: ${interview.employer}`, interview.job, interview.app],
);
await db.query(
  `INSERT INTO document_versions (candidate_id, job_id, application_id, kind, label, version, content_md, content_sha256, origin, producing_agent, model_used, qa_status, structured_content)
   VALUES ($1, $2, $3, 'interview_prep', 'interview_prep', 1, 'Demo interview brief', 'demo-prep', 'agent_generated', 'interview_coach', 'claude-sonnet-5-5', 'not_applicable', $4) RETURNING id`,
  [candidateId, interview.job, interview.app, JSON.stringify({
    companyOverview: "Demo Bank is a labelled demo employer used to check the dashboard layout.",
    roleRequirements: ["Troubleshooting desktop and account issues", "Clear written ticket notes"],
    relevantExperience: [{ point: "Demo: support work for small-business clients", factKeys: [] }],
    likelyTopics: [{ topic: "Ticket triage", why: "The posting stresses first-response time." }],
    projectExamples: [{ project: "Demo project", story: "A short demo story about resolving a recurring login issue.", factKeys: [] }],
    questionsToAsk: ["How is on-call shared across the team?"],
    logistics: ["Video call, 45 minutes"],
  })],
).then(async ({ rows }) => db.query(`UPDATE applications SET interview_prep_document_id = $2 WHERE id = $1`, [interview.app, rows[0].id]));
const submitted = appIds.submitted!;
await db.query(
  `INSERT INTO human_actions (kind, title, detail, priority, dedupe_key, job_id, application_id, required_action, deferred_until)
   VALUES ('communication_review', $1, 'Demo: a recruiter asked whether you can start in January.', 'normal', 'demo-deferred', $2, $3, 'Decide how to answer the start-date question.', now() + interval '1 day')`,
  [`Recruiter question: ${submitted.employer}`, submitted.job, submitted.app],
);
const draft = (
  await db.query(
    `INSERT INTO communications (channel, direction, status, subject, body, source, classification, application_id)
     VALUES ('email', 'outbound', 'draft', 'Following up on my Web Developer application', 'Demo draft: a short, polite status inquiry. Not sent.', 'agent_draft', 'unclassified', $1) RETURNING id`,
    [submitted.app],
  )
).rows[0].id;
await db.query(
  `INSERT INTO follow_ups (application_id, category, due_on, status, communication_id, reason) VALUES ($1, 'status_inquiry', current_date, 'drafted', $2, 'No reply since the verified submission')`,
  [submitted.app, draft],
);
await db.query(
  `INSERT INTO notifications (kind, priority, title, body, link, dedupe_key) VALUES
   ('submission', 'high', $1, 'Submit was clicked but no confirmation appeared. Check your email.', $2, 'demo-unverified'),
   ('interview', 'normal', $3, 'A demo recruiter asked for interview times.', $4, 'demo-interview')`,
  [`Unconfirmed submission: ${unverified.employer}`, `/applications/${unverified.app}`, `Interview request: ${interview.employer}`, `/applications/${interview.app}`],
);
await db.query(
  `INSERT INTO weekly_reports (week_start, headline, content_md, metrics, recommendations, model_used)
   VALUES (date_trunc('week', current_date)::date - 1, 'Demo week: preparation is steady, submissions are waiting on approval',
           $1, $2, $3, 'claude-opus-5-5')`,
  [
    "## What happened\nDemo data. Eleven applications moved through preparation; one submission is unconfirmed.\n\n## What to watch\n- The unconfirmed submission needs a check of the inbox.\n- Two packages are ready and waiting for approval.",
    JSON.stringify({ jobs_discovered: 42, qualified: 11, packages_passed_qa: 6, submissions_verified: 2, submissions_unverified: 1, human_interventions: 5, employer_replies: 1, agent_failures: 0 }),
    JSON.stringify([
      { area: "Sources", recommendation: "Keep the demo board at review required for another week.", evidence: "Only 2 verified submissions so far.", requiresApproval: false },
      { area: "Pay floor", recommendation: "Consider whether the IT support floor is filtering out local roles.", evidence: "Demo: 4 local roles fell below the floor.", requiresApproval: true },
    ]),
  ],
);
await db.query(`INSERT INTO submission_policies (scope_type, scope_value, policy, note) VALUES ('adapter', 'workday', 'manual_only', 'Demo: Workday forms need an account; submit by hand.')`);
await db.query(
  `INSERT INTO authorizations (action, scope, decision, granted_by, details, created_at) VALUES
   ('submission_policy', 'adapter:workday', 'revoked', 'walid', '{"policy":"manual_only","note":"Demo: Workday forms need an account; submit by hand."}', now() - interval '2 days')`,
);
await db.query(
  `INSERT INTO authorizations (action, scope, decision, granted_by, details, application_id) VALUES ('submit_application', $1, 'rejected', 'walid', '{"note":"Demo: salary question unanswered"}', $2)`,
  [`application:${appIds.failed!.app}`, appIds.failed!.app],
);
console.log(`demo data seeded (worker ${worker})`);
await db.end();
