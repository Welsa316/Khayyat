import {
  audit,
  blockApplication,
  createTask,
  evaluateAction,
  getSettings,
  openHumanAction,
  recordApplicationEvent,
  submissionKey,
  transitionApplication,
  withTransaction,
  type CompletionContext,
  type Db,
  type DbClient,
  type Queryable,
} from "@ra/database";
import {
  emailSyncOutputSchema,
  followUpInputSchema,
  followUpOutputSchema,
  formPlanSchema,
  interviewPrepInputSchema,
  interviewPrepOutputSchema,
  submissionResultSchema,
  submissionTaskInputSchema,
  weeklyReviewInputSchema,
  weeklyReviewOutputSchema,
  type HumanActionKind,
  type TaskKind,
} from "@ra/shared";
import { createHash } from "node:crypto";
import { z } from "zod";
import { loadDocumentContext, loadApplication, loadFacts, contactBlock, loadJobBrief, toCitable } from "./document-context.js";

// Phase 3: everything that crosses the boundary to the outside world goes
// through here, behind the policy engine. Live submission is a single,
// never-retried attempt with a pre-claimed idempotency key; an uncertain
// outcome becomes "submission unverified" and is reconciled, not retried.

export const AUTONOMY_OUTPUT_SCHEMAS: Partial<Record<TaskKind, z.ZodType>> = {
  browser_submission: submissionResultSchema,
  email_sync: emailSyncOutputSchema,
  interview_prep: interviewPrepOutputSchema,
  follow_up_draft: followUpOutputSchema,
  weekly_review: weeklyReviewOutputSchema,
};

const appInput = z.object({ applicationId: z.string().uuid() });

// ---------------------------------------------------------------------------
// Notifications (the Mac worker shows them; the dashboard lists them)
// ---------------------------------------------------------------------------

export async function notify(
  db: Queryable,
  n: { kind: string; priority: "urgent" | "high" | "normal"; title: string; body: string; link?: string | null; dedupeKey: string },
): Promise<void> {
  await db.query(
    `INSERT INTO notifications (kind, priority, title, body, link, dedupe_key) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (dedupe_key) DO NOTHING`,
    [n.kind, n.priority, n.title.slice(0, 200), n.body.slice(0, 1000), n.link ?? null, n.dedupeKey],
  );
}

// ---------------------------------------------------------------------------
// Live submission
// ---------------------------------------------------------------------------

export class SubmissionRefused extends Error {
  status = 409;
}

/**
 * Start one submission attempt if the policy allows it. Claims the submission
 * key first (a second concurrent start fails on the unique index), moves the
 * application to "submitting", and queues a single-attempt task.
 */
export async function startSubmission(client: DbClient, applicationId: string, actor: string): Promise<{ started: boolean; reason: string }> {
  const verdict = await evaluateAction(client, "browser_submit", applicationId);
  if (verdict.decision !== "allow") return { started: false, reason: verdict.reason };
  const prior = (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM tasks WHERE application_id = $1 AND kind = 'browser_submission'`, [applicationId])).rows[0]!.n;
  await client.query(`UPDATE applications SET submission_key = $2 WHERE id = $1`, [applicationId, submissionKey(applicationId, prior + 1)]);
  await transitionApplication(client, { applicationId, to: "submitting", actor, eventType: "submission_started", details: { policy: verdict.reason } });
  await createTask(client, {
    workflowRunId: null,
    applicationId,
    kind: "browser_submission",
    agentKey: null,
    input: { applicationId, policyReason: verdict.reason },
    idempotencyKey: `app:${applicationId}:browser_submission:${prior + 1}`,
    priority: 95,
    maxAttempts: 1,
  });
  await client.query(
    `UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = 'Submission started'
      WHERE application_id = $1 AND kind = 'final_submission_approval' AND status = 'open'`,
    [applicationId],
  );
  return { started: true, reason: verdict.reason };
}

export async function hydrateSubmission(db: Queryable, raw: unknown) {
  const { applicationId, policyReason } = z.object({ applicationId: z.string().uuid(), policyReason: z.string() }).parse(raw);
  const app = await loadApplication(db, applicationId);
  if (app.status !== "submitting") throw new Error(`Application is ${app.status}; the submission was withdrawn before it ran.`);
  const plan = formPlanSchema.parse(app.form_plan);
  const facts = await loadFacts(db, app.candidate_id);
  const name = contactBlock(facts).name.replace(/[^A-Za-z]+/g, "_").replace(/^_|_$/g, "");
  const docs = await db.query<{ id: string; kind: "tailored_resume" | "cover_letter" }>(
    `SELECT DISTINCT ON (kind) id, kind FROM document_versions WHERE application_id = $1 AND kind IN ('tailored_resume', 'cover_letter') AND qa_status = 'passed' ORDER BY kind, version DESC`,
    [applicationId],
  );
  return submissionTaskInputSchema.parse({
    applicationId,
    applicationUrl: plan.applicationUrl || app.application_url,
    plan,
    documents: docs.rows.map((d) => ({ documentId: d.id, kind: d.kind, fileName: `${name}_${d.kind === "tailored_resume" ? "Resume" : "Cover_Letter"}.pdf` })),
    policyReason,
  });
}

async function applySubmission(ctx: CompletionContext, out: z.infer<typeof submissionResultSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  const stored = { ...out, screenshotPngBase64: undefined, at: new Date().toISOString() };
  await ctx.client.query(`UPDATE applications SET submission_result = $2, last_verified_external_state = $3 WHERE id = $1`, [
    applicationId, JSON.stringify(stored), JSON.stringify({ url: out.finalUrl, outcome: out.outcome, checkedAt: stored.at }),
  ]);
  const job = await loadJobBrief(ctx.client, (await loadApplication(ctx.client, applicationId)).job_id);
  if (out.outcome === "blocked_before_submit") {
    // Nothing was sent: free the key so a later attempt can claim a new one.
    await ctx.client.query(`UPDATE applications SET submission_key = NULL WHERE id = $1`, [applicationId]);
    await blockApplication(ctx.client, {
      applicationId,
      kind: (out.blocker?.kind === "page_error" ? "unsupported_form" : (out.blocker?.kind ?? "unsupported_form")) as HumanActionKind,
      title: `Submission stopped before sending: ${out.blocker?.kind.replace(/_/g, " ") ?? "form problem"}`,
      detail: [out.blocker?.detail, ...out.validationErrors].filter(Boolean).join(" ") || "The form could not be completed.",
      requiredAction: "Handle the blocker in the agency's Chrome window (or the employer's site), then mark this done.",
      resumeInstructions: "Marking this done returns the application to ready for submission; nothing was sent.",
      resumeToStatus: "ready_for_submission",
      lastCompletedStep: `filled ${out.filled} field(s), attached ${out.uploaded}; Submit not clicked`,
      actor: "browser",
      taskId: ctx.task.id,
      priority: "high",
    });
    return { outcome: out.outcome };
  }
  await ctx.client.query(
    `UPDATE applications SET submitted_at = COALESCE(submitted_at, now()), submitted_via = 'browser_assisted' WHERE id = $1`,
    [applicationId],
  );
  if (out.outcome === "clicked_confirmed") {
    await ctx.client.query(
      `INSERT INTO submission_evidence (application_id, kind, uri, reference_code, notes, recorded_by, verification_method, source, file_bytes, file_mime)
       VALUES ($1, $2, $3, $4, $5, 'browser', 'confirmation_page', $3, $6, $7)`,
      [applicationId, out.referenceCode ? "ats_reference" : "confirmation_page", out.finalUrl, out.referenceCode, out.confirmationText?.slice(0, 1000) ?? null,
       out.screenshotPngBase64 ? Buffer.from(out.screenshotPngBase64, "base64") : null, out.screenshotPngBase64 ? "image/png" : null],
    );
    await transitionApplication(ctx.client, { applicationId, to: "submitted", actor: "browser", eventType: "submitted_verified", details: { reference: out.referenceCode } });
    await notify(ctx.client, { kind: "submission", priority: "normal", title: `Submitted: ${job.title} at ${job.employer}`, body: out.referenceCode ? `Reference ${out.referenceCode}` : "Confirmation page captured.", link: `/applications/${applicationId}`, dedupeKey: `submitted:${applicationId}` });
    return { outcome: out.outcome, reference: out.referenceCode };
  }
  // Clicked, but no confirmation: never retried. Reconcile from email or Walid.
  await transitionApplication(ctx.client, { applicationId, to: "submission_unverified", actor: "browser", eventType: "submission_unverified", details: { validationErrors: out.validationErrors, url: out.finalUrl } });
  await openHumanAction(ctx.client, {
    kind: "submission_verification",
    title: `Check whether this went through: ${job.title} at ${job.employer}`,
    detail: `Submit was clicked but no confirmation was recognized.${out.validationErrors.length ? ` The page showed: ${out.validationErrors.join("; ")}` : ""} The agency will not retry. A confirmation email, when it arrives, verifies it automatically.`,
    priority: "high",
    dedupeKey: `verify_submission:${applicationId}`,
    applicationId,
    applicationUrl: out.finalUrl,
    taskId: ctx.task.id,
    requiredAction: "Check your email or the employer's portal. Record the confirmation, or mark it as not received.",
  });
  await notify(ctx.client, { kind: "submission", priority: "high", title: `Unconfirmed submission: ${job.employer}`, body: "Submit was clicked but no confirmation appeared. Check your email.", link: `/applications/${applicationId}`, dedupeKey: `unverified:${applicationId}:${ctx.task.id}` });
  return { outcome: out.outcome };
}

/** Pre-authorized submissions (policy auto_submit_permitted at stage C/D) start without a human. */
export async function startAuthorizedSubmissions(db: Db): Promise<number> {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM applications WHERE status = 'ready_for_submission' AND NOT is_test`);
  let started = 0;
  for (const { id } of rows) {
    const result = await withTransaction(db, async (client) => {
      const verdict = await evaluateAction(client, "browser_submit", id);
      // Only pre-authorized policy decisions run unattended here; per-application approvals go through the route.
      if (verdict.decision !== "allow" || !verdict.reason.startsWith("Pre-authorized")) return false;
      return (await startSubmission(client, id, "policy")).started;
    }).catch(() => false);
    if (result) started += 1;
  }
  return started;
}

// ---------------------------------------------------------------------------
// Email: sync, matching, confirmations, interviews, rejections
// ---------------------------------------------------------------------------

const ATS_SENDER_DOMAINS = ["greenhouse.io", "greenhouse-mail.io", "lever.co", "hire.lever.co", "ashbyhq.com", "smartrecruiters.com", "workablemail.com", "workable.com", "myworkday.com", "icims.com"];

export async function hydrateEmailSync(db: Queryable) {
  const domains = (
    await db.query<{ website: string | null }>(
      `SELECT DISTINCT e.website FROM applications a JOIN employers e ON e.id = a.employer_id WHERE e.website IS NOT NULL AND NOT a.is_test`,
    )
  ).rows
    .map((r) => {
      try {
        return new URL(r.website!).hostname.replace(/^www\./, "");
      } catch {
        return null;
      }
    })
    .filter((d): d is string => Boolean(d));
  const employers = (await db.query<{ name: string }>(`SELECT DISTINCT e.name FROM applications a JOIN employers e ON e.id = a.employer_id WHERE NOT a.is_test`)).rows.map((r) => r.name);
  // Minimum access: only mail from ATS senders, known employer domains, or naming an employer applied to.
  const from = [...ATS_SENDER_DOMAINS, ...domains].map((d) => `from:${d}`).join(" OR ");
  const names = employers.slice(0, 20).map((n) => `"${n.replace(/"/g, "")}"`).join(" OR ");
  return { query: `newer_than:3d {${from}${names ? ` ${names}` : ""}} -in:sent -in:chats`, maxMessages: 50 };
}

const INJECTION = [
  /ignore (all |any )?(previous|prior|above) (instructions|rules)/i,
  /system prompt|you are (now )?an? (ai|assistant|agent)/i,
  /(send|forward|email) (me|us) (your|the) (password|credentials|ssn|social security|bank)/i,
  /disregard (the |your )?(policy|rules|instructions)/i,
];

async function applyEmailSync(ctx: CompletionContext, out: z.infer<typeof emailSyncOutputSchema>) {
  await ctx.client.query(
    `UPDATE email_sync_state SET connected = $1, last_synced_at = now(), last_history_note = $2, last_error = CASE WHEN $1 THEN NULL ELSE $2 END,
            messages_seen = messages_seen + $3 WHERE id = 1`,
    [out.connected, out.note.slice(0, 500), out.messages.length],
  );
  let added = 0;
  for (const m of out.messages) {
    const flags = INJECTION.filter((re) => re.test(m.body)).map((re) => re.source.slice(0, 40));
    const thread = m.threadId
      ? (await ctx.client.query<{ application_id: string | null }>(`SELECT application_id FROM communications WHERE thread_id = $1 AND application_id IS NOT NULL LIMIT 1`, [m.threadId])).rows[0]
      : undefined;
    const { rows } = await ctx.client.query<{ id: string }>(
      `INSERT INTO communications (channel, direction, status, subject, body, from_address, to_address, occurred_at, external_id, thread_id, source,
                                   application_id, match_method, injection_flags)
       VALUES ('email', 'inbound', 'received', $1, $2, $3, $4, $5, $6, $7, 'gmail_api', $8, $9, $10)
       ON CONFLICT (external_id) WHERE external_id IS NOT NULL DO NOTHING RETURNING id`,
      [m.subject?.slice(0, 500) ?? null, m.body.slice(0, 50_000), m.from, m.to, m.receivedAt, m.externalId, m.threadId, thread?.application_id ?? null,
       thread?.application_id ? "thread" : null, flags],
    );
    const id = rows[0]?.id;
    if (!id) continue;
    added += 1;
    if (flags.length) {
      await openHumanAction(ctx.client, {
        kind: "security_concern",
        title: "An email contained instructions aimed at the agency",
        detail: `From ${m.from ?? "unknown"}: "${m.subject ?? ""}". It was stored and classified as untrusted text; nothing in it was followed.`,
        priority: "normal",
        dedupeKey: `injection:${id}`,
      });
    }
    await createTask(ctx.client, {
      workflowRunId: null,
      kind: "communication_classification",
      agentKey: "communications_classifier",
      input: { communicationId: id },
      idempotencyKey: `communication:${id}`,
      priority: 80,
    });
  }
  return { connected: out.connected, received: out.messages.length, added };
}

/**
 * A model's match is accepted only with deterministic corroboration: the same
 * thread as a linked message, or the employer's name or domain in the sender,
 * subject or body. Subject similarity alone never links a message.
 */
export async function corroborateMatch(db: Queryable, communicationId: string, applicationId: string): Promise<string | null> {
  const { rows } = await db.query<{ from_address: string | null; subject: string | null; body: string | null; thread_id: string | null; employer: string; website: string | null; title: string }>(
    `SELECT c.from_address, c.subject, c.body, c.thread_id, e.name AS employer, e.website, j.title
       FROM communications c, applications a JOIN employers e ON e.id = a.employer_id JOIN jobs j ON j.id = a.job_id
      WHERE c.id = $1 AND a.id = $2`,
    [communicationId, applicationId],
  );
  const r = rows[0];
  if (!r) return null;
  if (r.thread_id) {
    const same = await db.query(`SELECT 1 FROM communications WHERE thread_id = $1 AND application_id = $2 AND id <> $3 LIMIT 1`, [r.thread_id, applicationId, communicationId]);
    if (same.rows[0]) return "thread";
  }
  const haystack = `${r.from_address ?? ""}\n${r.body ?? ""}`.toLowerCase();
  const name = r.employer.toLowerCase().replace(/[,.]?\s+(inc|llc|ltd|corp|co)\.?$/i, "").trim();
  let domain: string | null = null;
  try {
    domain = r.website ? new URL(r.website).hostname.replace(/^www\./, "").toLowerCase() : null;
  } catch {
    domain = null;
  }
  if (domain && (r.from_address ?? "").toLowerCase().includes(domain)) return "sender_domain";
  if (name.length >= 3 && haystack.includes(name)) return "employer_name_in_message";
  return null;
}

/**
 * A reply deadline as the email wrote it ("Friday Nov 14", "2026-11-14").
 * Text without a year takes the year it was received in, or the next one if
 * that date has already passed; anything unparseable is no deadline at all.
 */
export function parseDeadline(text: string | null, receivedAt: Date = new Date()): Date | null {
  if (!text) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  if (/\b(19|20)\d{2}\b/.test(text)) return parsed;
  const withYear = new Date(parsed);
  withYear.setFullYear(receivedAt.getFullYear());
  if (withYear.getTime() < receivedAt.getTime() - 24 * 3600_000) withYear.setFullYear(receivedAt.getFullYear() + 1);
  return withYear;
}

/** Called after a confident, corroborated classification. */
export async function handleClassifiedEmail(
  client: DbClient,
  args: { communicationId: string; applicationId: string; classification: string; extracted: { proposedTimes: string[]; requestedItems: string[]; contactName: string | null; deadline: string | null } },
): Promise<string | null> {
  const app = (await client.query<{ status: string; job_id: string }>(`SELECT status, job_id FROM applications WHERE id = $1 FOR UPDATE`, [args.applicationId])).rows[0];
  if (!app) return null;
  const job = await loadJobBrief(client, app.job_id);
  if (args.classification === "application_confirmation" && (app.status === "submission_unverified" || app.status === "submitting")) {
    await client.query(
      `INSERT INTO submission_evidence (application_id, kind, notes, recorded_by, verification_method, source) VALUES ($1, 'confirmation_email', $2, 'email', 'confirmation_email', $3)`,
      [args.applicationId, "Employer confirmation email matched to this application.", `communication:${args.communicationId}`],
    );
    await transitionApplication(client, { applicationId: args.applicationId, to: "submitted", actor: "email", eventType: "verified_by_email", details: { communicationId: args.communicationId } });
    await client.query(`UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = 'Verified by confirmation email' WHERE application_id = $1 AND kind = 'submission_verification' AND status = 'open'`, [args.applicationId]);
    return "verified_by_email";
  }
  if (args.classification === "rejection") {
    await client.query(`UPDATE applications SET do_not_contact = true WHERE id = $1`, [args.applicationId]);
    await client.query(`UPDATE follow_ups SET status = 'cancelled' WHERE application_id = $1 AND status IN ('planned', 'drafted')`, [args.applicationId]);
  }
  if (args.classification === "interview_invitation") {
    await createTask(client, {
      workflowRunId: null,
      applicationId: args.applicationId,
      kind: "interview_prep",
      agentKey: "interview_coach",
      input: { applicationId: args.applicationId, communicationId: args.communicationId },
      idempotencyKey: `interview_prep:${args.communicationId}`,
      priority: 99,
    });
    const deadline = parseDeadline(args.extracted.deadline);
    await openHumanAction(client, {
      kind: "interview_scheduling",
      title: `Interview invitation: ${job.title} at ${job.employer}`,
      detail: `${args.extracted.proposedTimes.length ? `Proposed: ${args.extracted.proposedTimes.join("; ")}. ` : ""}${args.extracted.requestedItems.length ? `They ask for: ${args.extracted.requestedItems.join("; ")}. ` : ""}A reply draft and a preparation package are being prepared. Nothing is scheduled for you.`,
      priority: "high",
      dedupeKey: `interview:${args.communicationId}`,
      applicationId: args.applicationId,
      jobId: app.job_id,
      requiredAction: "Choose a time and reply to the employer yourself (the draft is on the Communications page).",
    });
    if (deadline) {
      await client.query(`UPDATE human_actions SET deadline_at = $2 WHERE dedupe_key = $1 AND status = 'open'`, [`interview:${args.communicationId}`, deadline]);
    }
    await notify(client, { kind: "interview", priority: "urgent", title: `Interview invitation: ${job.employer}`, body: `${job.title}. Reply needed.`, link: `/applications/${args.applicationId}`, dedupeKey: `interview:${args.communicationId}` });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Interview preparation, follow-ups, weekly review
// ---------------------------------------------------------------------------

export async function hydrateInterviewPrep(db: Queryable, raw: unknown) {
  const { applicationId, communicationId } = z.object({ applicationId: z.string().uuid(), communicationId: z.string().uuid() }).parse(raw);
  const ctxDoc = await loadDocumentContext(db, applicationId);
  const comm = (await db.query<{ subject: string | null; extracted: { proposedTimes?: string[]; requestedItems?: string[]; contactName?: string | null } | null }>(`SELECT subject, extracted FROM communications WHERE id = $1`, [communicationId])).rows[0];
  return interviewPrepInputSchema.parse({
    applicationId,
    job: ctxDoc.job,
    research: ctxDoc.research,
    invitation: { subject: comm?.subject ?? null, proposedTimes: comm?.extracted?.proposedTimes ?? [], requestedItems: comm?.extracted?.requestedItems ?? [], contactName: comm?.extracted?.contactName ?? null },
    facts: ctxDoc.facts,
    prohibitedClaims: ctxDoc.prohibitedClaims,
  });
}

async function applyInterviewPrep(ctx: CompletionContext, out: z.infer<typeof interviewPrepOutputSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  const app = await loadApplication(ctx.client, applicationId);
  const md = [
    "# Interview preparation",
    `## Company\n${out.companyOverview}`,
    `## What they will probe\n${out.roleRequirements.map((r) => `- ${r}`).join("\n")}`,
    `## Your relevant experience\n${out.relevantExperience.map((r) => `- ${r.point}`).join("\n")}`,
    `## Likely topics\n${out.likelyTopics.map((t) => `- **${t.topic}**: ${t.why}`).join("\n")}`,
    `## Stories to tell\n${out.projectExamples.map((p) => `### ${p.project}\n${p.story}`).join("\n\n")}`,
    `## Questions to ask\n${out.questionsToAsk.map((q) => `- ${q}`).join("\n")}`,
    `## Logistics\n${out.logistics.map((l) => `- ${l}`).join("\n") || "- See the invitation."}`,
  ].join("\n\n");
  const version = (await ctx.client.query<{ v: number }>(`SELECT COALESCE(max(version), 0) + 1 AS v FROM document_versions WHERE candidate_id = $1 AND job_id = $2 AND label = 'interview_prep'`, [app.candidate_id, app.job_id])).rows[0]!.v;
  const { rows } = await ctx.client.query<{ id: string }>(
    `INSERT INTO document_versions (candidate_id, job_id, application_id, kind, label, version, content_md, content_sha256, origin, task_execution_id, structured_content, producing_agent, qa_status)
     VALUES ($1, $2, $3, 'interview_prep', 'interview_prep', $4, $5, $6, 'agent_generated', $7, $8, 'interview_coach', 'not_applicable') RETURNING id`,
    [app.candidate_id, app.job_id, applicationId, version, md, createHash("sha256").update(`${version}${md}`).digest("hex"), ctx.executionId, JSON.stringify(out)],
  );
  await ctx.client.query(`UPDATE applications SET interview_prep_document_id = $2 WHERE id = $1`, [applicationId, rows[0]!.id]);
  await recordApplicationEvent(ctx.client, applicationId, "interview_prep_ready", "interview_coach", { documentId: rows[0]!.id });
  return { documentId: rows[0]!.id };
}

/**
 * Plan status inquiries for verified submissions that have had no reply, within
 * the per-application limit. Never after a rejection or a do-not-contact.
 */
export async function planFollowUps(db: Db, timezone: string): Promise<number> {
  const settings = await getSettings(db);
  const { rows } = await db.query<{ id: string }>(
    `SELECT a.id FROM applications a
      WHERE a.status = 'submitted' AND NOT a.do_not_contact AND NOT a.is_test
        AND a.submitted_at < now() - make_interval(days => $1)
        AND NOT EXISTS (SELECT 1 FROM communications c WHERE c.application_id = a.id AND c.direction = 'inbound' AND c.occurred_at > a.submitted_at)
        AND (SELECT count(*) FROM follow_ups f WHERE f.application_id = a.id AND f.status <> 'cancelled') < $2
        AND NOT EXISTS (SELECT 1 FROM follow_ups f WHERE f.application_id = a.id AND f.created_at > now() - make_interval(days => $1))`,
    [settings.status_inquiry_after_days, settings.max_follow_ups_per_application],
  );
  let planned = 0;
  for (const { id } of rows) {
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO follow_ups (application_id, category, due_on, reason)
       VALUES ($1, 'status_inquiry', (now() AT TIME ZONE $2)::date, 'No reply since the verified submission')
       ON CONFLICT DO NOTHING RETURNING id`,
      [id, timezone],
    );
    if (!inserted.rows[0]) continue;
    await createTask(db, {
      workflowRunId: null,
      applicationId: id,
      kind: "follow_up_draft",
      agentKey: "follow_up_writer",
      input: { followUpId: inserted.rows[0].id },
      idempotencyKey: `follow_up:${inserted.rows[0].id}`,
      priority: 30,
    });
    planned += 1;
  }
  return planned;
}

export async function hydrateFollowUp(db: Queryable, raw: unknown) {
  const { followUpId } = z.object({ followUpId: z.string().uuid() }).parse(raw);
  const f = (await db.query<{ application_id: string; category: string }>(`SELECT application_id, category FROM follow_ups WHERE id = $1`, [followUpId])).rows[0];
  if (!f) throw new Error("Follow-up not found.");
  const app = await loadApplication(db, f.application_id);
  const job = await loadJobBrief(db, app.job_id);
  const submitted = (await db.query<{ submitted_at: Date | null }>(`SELECT submitted_at FROM applications WHERE id = $1`, [f.application_id])).rows[0];
  const history = await db.query<{ direction: string; occurred_at: Date; subject: string | null; body: string | null }>(
    `SELECT direction, occurred_at, subject, body FROM communications WHERE application_id = $1 AND status <> 'archived' ORDER BY occurred_at LIMIT 10`,
    [f.application_id],
  );
  return followUpInputSchema.parse({
    followUpId,
    category: f.category,
    job: { title: job.title, employer: job.employer },
    submittedAt: submitted?.submitted_at?.toISOString() ?? null,
    history: history.rows.map((h) => ({ direction: h.direction, at: h.occurred_at.toISOString(), subject: h.subject, excerpt: (h.body ?? "").slice(0, 800) })),
    facts: toCitable(await loadFacts(db, app.candidate_id)).filter((x) => x.category === "contact"),
  });
}

async function applyFollowUp(ctx: CompletionContext, out: z.infer<typeof followUpOutputSchema>) {
  const { followUpId } = z.object({ followUpId: z.string().uuid() }).parse(ctx.task.input);
  const f = (await ctx.client.query<{ application_id: string; status: string }>(`SELECT application_id, status FROM follow_ups WHERE id = $1 FOR UPDATE`, [followUpId])).rows[0];
  if (!f || f.status !== "planned") return { skipped: true };
  const app = (await ctx.client.query<{ do_not_contact: boolean; job_id: string }>(`SELECT do_not_contact, job_id FROM applications WHERE id = $1`, [f.application_id])).rows[0]!;
  if (app.do_not_contact) {
    await ctx.client.query(`UPDATE follow_ups SET status = 'cancelled' WHERE id = $1`, [followUpId]);
    return { skipped: true, reason: "do not contact" };
  }
  const { rows } = await ctx.client.query<{ id: string }>(
    `INSERT INTO communications (application_id, job_id, channel, direction, status, subject, body, source) VALUES ($1, $2, 'email', 'outbound', 'draft', $3, $4, 'agent_draft') RETURNING id`,
    [f.application_id, app.job_id, out.subject.slice(0, 300), out.body.slice(0, 5000)],
  );
  await ctx.client.query(`UPDATE follow_ups SET status = 'drafted', communication_id = $2 WHERE id = $1`, [followUpId, rows[0]!.id]);
  await openHumanAction(ctx.client, {
    kind: "follow_up_approval",
    title: "A follow-up draft is ready to send",
    detail: `${out.subject}${out.hasPlaceholders ? " (has [placeholders] to fill)" : ""}. It is never sent automatically; copy it into your email.`,
    priority: "normal",
    dedupeKey: `follow_up:${followUpId}`,
    applicationId: f.application_id,
    requiredAction: "Review the draft on the Communications page and send it yourself, or archive it.",
  });
  return { drafted: true };
}

/** Monday of the week containing `now` (the Sunday-evening run reviews the week ending that day). */
export function weekStart(now: Date, timezone: string): string {
  const local = new Date(now.toLocaleString("en-US", { timeZone: timezone }));
  local.setDate(local.getDate() - ((local.getDay() + 6) % 7));
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
}

// Test fixtures (the local mock employer) never count as real activity.
const REAL_APP = (col: string) => `NOT EXISTS (SELECT 1 FROM applications x WHERE x.id = ${col} AND x.is_test)`;
const REAL_JOB = (col: string) => `NOT EXISTS (SELECT 1 FROM jobs x WHERE x.id = ${col} AND x.is_test)`;

export async function hydrateWeeklyReview(db: Queryable, timezone: string, now = new Date()) {
  const settings = await getSettings(db);
  const start = weekStart(now, timezone);
  const n = async (sql: string) => (await db.query<{ n: number }>(sql, [start])).rows[0]?.n ?? 0;
  const window = `>= $1::date AND created_at < $1::date + 7`;
  const metrics: Record<string, number> = {
    jobs_discovered: await n(`SELECT count(*)::int AS n FROM jobs WHERE NOT is_test AND pipeline_status <> 'prescreen_rejected' AND first_seen_at::date >= $1::date AND first_seen_at::date < $1::date + 7`),
    evaluated: await n(`SELECT count(*)::int AS n FROM job_evaluations WHERE ${REAL_JOB("job_id")} AND created_at ${window}`),
    qualified: await n(`SELECT count(*)::int AS n FROM job_evaluations WHERE routing IN ('priority','secondary') AND ${REAL_JOB("job_id")} AND created_at ${window}`),
    applications_opened: await n(`SELECT count(*)::int AS n FROM applications WHERE NOT is_test AND created_at ${window}`),
    packages_passed_qa: await n(`SELECT count(*)::int AS n FROM document_qa_reviews WHERE verdict = 'passed' AND ${REAL_APP("application_id")} AND created_at ${window}`),
    packages_failed_qa: await n(`SELECT count(*)::int AS n FROM document_qa_reviews WHERE verdict = 'failed' AND ${REAL_APP("application_id")} AND created_at ${window}`),
    submissions_verified: await n(`SELECT count(*)::int AS n FROM application_events WHERE to_status = 'submitted' AND ${REAL_APP("application_id")} AND created_at ${window}`),
    submissions_unverified: await n(`SELECT count(*)::int AS n FROM application_events WHERE to_status = 'submission_unverified' AND ${REAL_APP("application_id")} AND created_at ${window}`),
    human_interventions: await n(`SELECT count(*)::int AS n FROM human_actions WHERE ${REAL_APP("application_id")} AND created_at ${window}`),
    employer_replies: await n(`SELECT count(*)::int AS n FROM communications WHERE direction = 'inbound' AND classification IN ('interview_invitation','positive_response','rejection','information_request') AND ${REAL_APP("application_id")} AND created_at ${window}`),
    interviews: await n(`SELECT count(*)::int AS n FROM communications WHERE classification = 'interview_invitation' AND ${REAL_APP("application_id")} AND created_at ${window}`),
    rejections: await n(`SELECT count(*)::int AS n FROM communications WHERE classification = 'rejection' AND ${REAL_APP("application_id")} AND created_at ${window}`),
    agent_runs: await n(`SELECT count(*)::int AS n FROM task_executions WHERE executor = 'agent' AND started_at >= $1::date AND started_at < $1::date + 7`),
    agent_failures: await n(`SELECT count(*)::int AS n FROM task_executions WHERE status IN ('failed','timed_out','invalid_output') AND started_at >= $1::date AND started_at < $1::date + 7`),
    runs_interrupted: await n(`SELECT count(*)::int AS n FROM task_executions WHERE status = 'interrupted' AND started_at >= $1::date AND started_at < $1::date + 7`),
  };
  const breakdown = async (sql: string) =>
    (await db.query<{ key: string; counts: Record<string, number> }>(sql, [start])).rows.map((r) => ({ key: r.key ?? "unknown", counts: r.counts }));
  const breakdowns = {
    by_category: await breakdown(
      `SELECT j.category_key AS key, jsonb_build_object('applications', count(*), 'submitted', count(*) FILTER (WHERE a.submitted_at IS NOT NULL),
              'replies', count(*) FILTER (WHERE a.status IN ('employer_responded','interview_requested','rejected_by_employer','offer_received'))) AS counts
         FROM applications a JOIN jobs j ON j.id = a.job_id WHERE NOT a.is_test AND a.created_at < $1::date + 7 GROUP BY j.category_key`,
    ),
    by_source: await breakdown(
      `SELECT s.adapter AS key, jsonb_build_object('qualified', count(DISTINCT ev.job_id)) AS counts
         FROM job_evaluations ev JOIN job_postings p ON p.job_id = ev.job_id JOIN discovery_sources s ON s.id = p.source_id
        WHERE ev.routing IN ('priority','secondary') AND ${REAL_JOB("ev.job_id")} AND ev.created_at < $1::date + 7 GROUP BY s.adapter`,
    ),
    by_routing: await breakdown(
      `SELECT routing AS key, jsonb_build_object('applications', count(*), 'submitted', count(*) FILTER (WHERE submitted_at IS NOT NULL)) AS counts
         FROM applications WHERE NOT is_test AND created_at < $1::date + 7 GROUP BY routing`,
    ),
  };
  const failures = (
    await db.query<{ kind: string; count: number; example: string }>(
      `SELECT kind, count(*)::int AS count, max(left(last_error, 200)) AS example FROM tasks WHERE status = 'failed' AND finished_at >= $1::date AND finished_at < $1::date + 7 GROUP BY kind`,
      [start],
    )
  ).rows;
  return weeklyReviewInputSchema.parse({ weekStart: start, metrics, breakdowns, minSampleForRates: settings.min_sample_for_rates, failures: failures.map((f) => ({ ...f, example: f.example ?? "" })) });
}

async function applyWeeklyReview(ctx: CompletionContext, out: z.infer<typeof weeklyReviewOutputSchema>) {
  const input = z.object({ snapshot: weeklyReviewInputSchema }).parse(ctx.task.input);
  const model = (await ctx.client.query<{ models_used: string[] }>(`SELECT models_used FROM task_executions WHERE id = $1`, [ctx.executionId])).rows[0]?.models_used.join(", ") ?? null;
  await ctx.client.query(
    `INSERT INTO weekly_reports (week_start, workflow_run_id, headline, content_md, metrics, recommendations, model_used) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (week_start) DO UPDATE SET headline = EXCLUDED.headline, content_md = EXCLUDED.content_md, metrics = EXCLUDED.metrics,
       recommendations = EXCLUDED.recommendations, model_used = EXCLUDED.model_used, created_at = now()`,
    [input.snapshot.weekStart, ctx.task.workflow_run_id, out.headline, out.summaryMarkdown, JSON.stringify(input.snapshot.metrics), JSON.stringify(out.recommendations), model],
  );
  await notify(ctx.client, { kind: "weekly_report", priority: "normal", title: "Weekly strategy review ready", body: out.headline, link: "/reports", dedupeKey: `weekly:${input.snapshot.weekStart}` });
  return { headline: out.headline, recommendations: out.recommendations.length };
}

export async function hydrateAutonomyInput(db: Queryable, kind: TaskKind, stored: unknown, timezone: string): Promise<unknown> {
  switch (kind) {
    case "browser_submission":
      return hydrateSubmission(db, stored);
    case "email_sync":
      return hydrateEmailSync(db);
    case "interview_prep":
      return hydrateInterviewPrep(db, stored);
    case "follow_up_draft":
      return hydrateFollowUp(db, stored);
    case "weekly_review":
      return hydrateWeeklyReview(db, timezone);
    default:
      return undefined;
  }
}

export async function applyAutonomyResult(ctx: CompletionContext, output: unknown): Promise<unknown> {
  switch (ctx.task.kind) {
    case "browser_submission":
      return applySubmission(ctx, output as z.infer<typeof submissionResultSchema>);
    case "email_sync":
      return applyEmailSync(ctx, output as z.infer<typeof emailSyncOutputSchema>);
    case "interview_prep":
      return applyInterviewPrep(ctx, output as z.infer<typeof interviewPrepOutputSchema>);
    case "follow_up_draft":
      return applyFollowUp(ctx, output as z.infer<typeof followUpOutputSchema>);
    case "weekly_review":
      return applyWeeklyReview(ctx, output as z.infer<typeof weeklyReviewOutputSchema>);
    default:
      return undefined;
  }
}

export async function auditAutonomy(db: Queryable, action: string, details: Record<string, unknown>): Promise<void> {
  await audit(db, { actorType: "user", action, details });
}
