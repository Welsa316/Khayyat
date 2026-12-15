import { activationAllowed, isPlausibleEmployerName } from "./source-discovery.js";
import { createHash } from "node:crypto";
import {
  blockApplication,
  getSettings,
  openHumanAction,
  recordApplicationEvent,
  transitionApplication,
  type CompletionContext,
  type DbClient,
  type Queryable,
} from "@ra/database";
import { coverLetterToText, deterministicQa, qaVerdict, resumeToText } from "@ra/document-engine";
import {
  browserResultSchema,
  classificationOutputSchema,
  normalizeEmployer,
  coverLetterTaskOutputSchema,
  preparationTaskOutputSchema,
  qaTaskOutputSchema,
  researchTaskOutputSchema,
  resumeTaskOutputSchema,
  scoutingTaskOutputSchema,
  SUBMITTED_STATUSES,
  sensitiveTopic,
  type ApplicationStatus,
  type BrowserResult,
  type CoverLetterContent,
  type HumanActionKind,
  type ResumeContent,
  type TaskKind,
} from "@ra/shared";
import { z } from "zod";
import { snapshotProfileVersion } from "../candidate/facts.js";
import { contactBlock, loadApplication, loadFacts, loadJobBrief, toQaFacts } from "./document-context.js";
import { applyAutonomyResult, AUTONOMY_OUTPUT_SCHEMAS, corroborateMatch, handleClassifiedEmail } from "./autonomy.js";
import { openReadyAction } from "./pipeline.js";

// Result writers for the production line. Like the Phase 1 writers they run
// inside the transaction that completes the task: throwing rolls everything
// back and the attempt is retried.

export const PIPELINE_OUTPUT_SCHEMAS: Partial<Record<TaskKind, z.ZodType>> = {
  ...AUTONOMY_OUTPUT_SCHEMAS,
  employer_scouting: scoutingTaskOutputSchema,
  employer_research: researchTaskOutputSchema,
  resume_generation: resumeTaskOutputSchema,
  cover_letter_generation: coverLetterTaskOutputSchema,
  document_qa: qaTaskOutputSchema,
  application_preparation: preparationTaskOutputSchema,
  browser_preparation: browserResultSchema,
  communication_classification: classificationOutputSchema,
};

const appInput = z.object({ applicationId: z.string().uuid() });

async function executionModel(ctx: CompletionContext): Promise<string | null> {
  const { rows } = await ctx.client.query<{ models_used: string[]; model_requested: string | null }>(
    `SELECT models_used, model_requested FROM task_executions WHERE id = $1`,
    [ctx.executionId],
  );
  return rows[0]?.models_used.join(", ") || rows[0]?.model_requested || null;
}

async function applyResearch(ctx: CompletionContext, out: z.infer<typeof researchTaskOutputSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  const app = await loadApplication(ctx.client, applicationId);
  const job = await loadJobBrief(ctx.client, app.job_id);
  const settings = await getSettings(ctx.client);
  // Sources must be pages the worker actually fetched; anything else is dropped.
  const fetched = new Set(out.pagesFetched.filter((p) => p.ok).map((p) => p.url));
  const sources = out.research.sourcesUsed.filter((s) => fetched.has(s.url));
  const r = out.research;
  const { rows } = await ctx.client.query<{ id: string }>(
    `INSERT INTO employer_research (employer_id, task_id, summary, industry, size_estimate, legitimacy, legitimacy_signals, stability_signals,
                                    benefits_notes, application_process_notes, talking_points, red_flags, sources, model_used, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now() + make_interval(days => $15)) RETURNING id`,
    [job.employerId, ctx.task.id, r.summary, r.industry, r.sizeEstimate, r.legitimacy, r.legitimacySignals, r.stabilitySignals,
     r.benefitsNotes, r.applicationProcessNotes, r.talkingPoints, r.redFlags, JSON.stringify(sources), await executionModel(ctx), settings.research_cache_days],
  );
  await ctx.client.query(`UPDATE applications SET research_id = $2 WHERE id = $1`, [applicationId, rows[0]!.id]);
  if (app.status === "researching") {
    if (r.legitimacy === "concerns") {
      await blockApplication(ctx.client, {
        applicationId,
        kind: "verify_information",
        title: `Employer legitimacy concerns: ${job.employer}`,
        detail: `Research found: ${r.redFlags.join("; ") || "concerning signals"}. Nothing will be prepared until you decide.`,
        requiredAction: "Review the employer brief. Withdraw the application, or mark this done to continue.",
        resumeInstructions: "Marking this done continues to document generation.",
        resumeToStatus: "generating_documents",
        lastCompletedStep: "employer research",
        actor: "employer_researcher",
        taskId: ctx.task.id,
      });
    } else {
      await transitionApplication(ctx.client, {
        applicationId, to: "generating_documents", actor: "employer_researcher", set: { last_completed_step: "employer research" },
      });
    }
  }
  return { researchId: rows[0]!.id, legitimacy: r.legitimacy, sources: sources.length, pagesFetched: out.pagesFetched.length };
}

function decodePdf(base64: string): Buffer {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("Rendered document is not a PDF.");
  return bytes;
}

async function storeDocument(
  ctx: CompletionContext,
  args: {
    applicationId: string;
    kind: "tailored_resume" | "cover_letter";
    contentText: string;
    structured: unknown;
    rendered: { html: string; pdfBase64: string; extractedText: string; pageCount: number };
    agent: string;
    profileVersionId: string | null;
  },
): Promise<string> {
  const app = await loadApplication(ctx.client, args.applicationId);
  const pdf = decodePdf(args.rendered.pdfBase64);
  const next = (
    await ctx.client.query<{ v: number }>(
      `SELECT COALESCE(max(version), 0) + 1 AS v FROM document_versions WHERE candidate_id = $1 AND job_id = $2 AND label = $3`,
      [app.candidate_id, app.job_id, args.kind],
    )
  ).rows[0]!.v;
  // Regeneration creates a new version; earlier ones stay, marked superseded.
  await ctx.client.query(
    `UPDATE document_versions SET qa_status = 'superseded' WHERE application_id = $1 AND qa_status IN ('pending', 'failed', 'passed')
       AND (kind = $2 OR ($2 = 'tailored_resume' AND kind = 'cover_letter'))`,
    [args.applicationId, args.kind],
  );
  const sha = createHash("sha256").update(`${next}\n${JSON.stringify(args.structured)}`).digest("hex");
  const { rows } = await ctx.client.query<{ id: string }>(
    `INSERT INTO document_versions (candidate_id, job_id, application_id, kind, label, version, content_md, content_sha256, origin,
                                    task_execution_id, structured_content, producing_agent, model_used, profile_version_id, qa_status,
                                    page_count, extracted_text)
     VALUES ($1,$2,$3,$4,$4,$5,$6,$7,'agent_generated',$8,$9,$10,$11,$12,'pending',$13,$14) RETURNING id`,
    [app.candidate_id, app.job_id, args.applicationId, args.kind, next, args.contentText, sha, ctx.executionId, JSON.stringify(args.structured),
     args.agent, await executionModel(ctx), args.profileVersionId, args.rendered.pageCount, args.rendered.extractedText.slice(0, 50_000)],
  );
  const id = rows[0]!.id;
  const store = async (format: "pdf" | "html", mime: string, bytes: Buffer) =>
    ctx.client.query(
      `INSERT INTO document_files (document_version_id, format, mime, bytes, sha256, size_bytes) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, format, mime, bytes, createHash("sha256").update(bytes).digest("hex"), bytes.length],
    );
  await store("pdf", "application/pdf", pdf);
  await store("html", "text/html; charset=utf-8", Buffer.from(args.rendered.html, "utf8"));
  await ctx.client.query(`UPDATE document_versions SET storage_location = $2 WHERE id = $1`, [id, `postgres:document_files?document_version_id=${id}`]);
  await recordApplicationEvent(ctx.client, args.applicationId, "document_generated", args.agent, { documentId: id, kind: args.kind, version: next });
  return id;
}

async function profileVersion(client: DbClient, candidateId: string): Promise<string | null> {
  // The version whose hash matches the facts now, not merely the newest row.
  return (await snapshotProfileVersion(client, candidateId, "document generated")).id;
}

async function applyResume(ctx: CompletionContext, out: z.infer<typeof resumeTaskOutputSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  const app = await loadApplication(ctx.client, applicationId);
  const contact = contactBlock(await loadFacts(ctx.client, app.candidate_id));
  const id = await storeDocument(ctx, {
    applicationId, kind: "tailored_resume", contentText: resumeToText(contact, out.content), structured: out.content,
    rendered: out.rendered, agent: "resume_architect", profileVersionId: await profileVersion(ctx.client, app.candidate_id),
  });
  return { documentId: id, pages: out.rendered.pageCount };
}

async function applyCoverLetter(ctx: CompletionContext, out: z.infer<typeof coverLetterTaskOutputSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  if (!out.content.needed || !out.content.letter) {
    // An earlier letter was reviewed with an earlier resume: it never rides along.
    await ctx.client.query(
      `UPDATE document_versions SET qa_status = 'superseded' WHERE application_id = $1 AND kind = 'cover_letter' AND qa_status IN ('pending', 'passed', 'failed')`,
      [applicationId],
    );
    await recordApplicationEvent(ctx.client, applicationId, "cover_letter_skipped", "application_writer", { reason: out.content.reason });
    return { skipped: true, reason: out.content.reason };
  }
  if (!out.rendered) throw new Error("A cover letter was written but not rendered.");
  const app = await loadApplication(ctx.client, applicationId);
  const contact = contactBlock(await loadFacts(ctx.client, app.candidate_id));
  const id = await storeDocument(ctx, {
    applicationId, kind: "cover_letter", contentText: coverLetterToText(contact, out.content.letter), structured: out.content,
    rendered: out.rendered, agent: "application_writer", profileVersionId: await profileVersion(ctx.client, app.candidate_id),
  });
  return { documentId: id };
}

/** The current (pending) documents of a package, loaded for QA. */
export async function loadPackage(client: Queryable, applicationId: string) {
  const { rows } = await client.query<{ id: string; kind: string; structured_content: unknown; extracted_text: string | null; page_count: number | null }>(
    `SELECT DISTINCT ON (kind) id, kind, structured_content, extracted_text, page_count
       FROM document_versions WHERE application_id = $1 AND kind IN ('tailored_resume', 'cover_letter') AND qa_status = 'pending'
      ORDER BY kind, version DESC`,
    [applicationId],
  );
  const resume = rows.find((r) => r.kind === "tailored_resume");
  const letter = rows.find((r) => r.kind === "cover_letter");
  return {
    resume: resume ? { id: resume.id, content: resume.structured_content as ResumeContent, extractedText: resume.extracted_text ?? "", pageCount: resume.page_count ?? 0 } : null,
    coverLetter: letter ? { id: letter.id, content: letter.structured_content as CoverLetterContent, extractedText: letter.extracted_text ?? "" } : null,
  };
}

export async function otherEmployers(client: Queryable, applicationId: string): Promise<string[]> {
  return (
    await client.query<{ name: string }>(
      `SELECT DISTINCT e.name FROM applications a JOIN employers e ON e.id = a.employer_id
        WHERE a.id <> $1 AND a.status NOT IN ('withdrawn', 'rejected')`,
      [applicationId],
    )
  ).rows.map((r) => r.name);
}

async function applyQa(ctx: CompletionContext, out: z.infer<typeof qaTaskOutputSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  const app = await loadApplication(ctx.client, applicationId);
  const job = await loadJobBrief(ctx.client, app.job_id);
  const facts = await loadFacts(ctx.client, app.candidate_id);
  const pkg = await loadPackage(ctx.client, applicationId);
  if (!pkg.resume) throw new Error("No pending resume to review.");
  // Re-run the deterministic checks here: the worker's verdict is not trusted.
  const deterministic = deterministicQa({
    job: { title: job.title, employer: job.employer },
    contact: contactBlock(facts),
    resume: pkg.resume,
    coverLetter: pkg.coverLetter,
    facts: toQaFacts(facts),
    otherEmployers: await otherEmployers(ctx.client, applicationId),
  });
  const verdict = qaVerdict(deterministic, out.review);
  const docIds = [pkg.resume.id, ...(pkg.coverLetter ? [pkg.coverLetter.id] : [])];
  await ctx.client.query(
    `INSERT INTO document_qa_reviews (application_id, task_id, revision, verdict, deterministic_findings, model_findings, reviewer_model, document_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [applicationId, ctx.task.id, app.document_revisions, verdict, JSON.stringify(deterministic), JSON.stringify(out.review?.findings ?? []), out.reviewerModel, docIds],
  );
  await ctx.client.query(`UPDATE document_versions SET qa_status = $2 WHERE id = ANY($1::uuid[])`, [docIds, verdict]);
  if (app.status !== "qa_pending") return { verdict, note: `application is ${app.status}; not moved` };

  if (verdict === "passed") {
    await transitionApplication(ctx.client, { applicationId, to: "documents_ready", actor: "document_qa_auditor", set: { last_completed_step: "documents passed QA" } });
    return { verdict };
  }
  const settings = await getSettings(ctx.client);
  // The next attempt (automatic or after Walid's review) always gets a fresh revision number.
  await ctx.client.query(`UPDATE applications SET document_revisions = document_revisions + 1 WHERE id = $1`, [applicationId]);
  if (app.document_revisions < settings.max_document_revisions) {
    await transitionApplication(ctx.client, {
      applicationId, to: "generating_documents", actor: "document_qa_auditor", eventType: "revision_requested",
      details: { revision: app.document_revisions + 1, blockers: [...deterministic, ...(out.review?.findings ?? [])].filter((f) => f.severity === "blocker").length },
    });
    return { verdict, revision: app.document_revisions + 1 };
  }
  // Bounded: no endless revision loop. A human decides what happens next.
  await blockApplication(ctx.client, {
    applicationId,
    kind: "document_qa_failed",
    title: `Documents failed QA ${app.document_revisions + 1} times: ${job.title} at ${job.employer}`,
    detail: [...deterministic, ...(out.review?.findings ?? [])]
      .filter((f) => f.severity !== "minor")
      .slice(0, 8)
      .map((f) => `• ${f.document}${f.location ? ` (${f.location})` : ""}: ${f.issue}`)
      .join("\n"),
    requiredAction: "Read the QA findings. Fix the underlying fact in the profile if it is wrong, then mark this done to regenerate, or withdraw.",
    resumeInstructions: "Marking this done regenerates the package once more with the findings as feedback.",
    resumeToStatus: "generating_documents",
    lastCompletedStep: "document QA",
    actor: "document_qa_auditor",
    taskId: ctx.task.id,
    documentIds: docIds,
  });
  return { verdict, blocked: true };
}

async function applyPreparation(ctx: CompletionContext, out: z.infer<typeof preparationTaskOutputSchema>) {
  const { applicationId } = appInput.parse(ctx.task.input);
  // The worker's plan is not trusted on sensitive questions: anything that
  // reads as one is cleared and left for Walid, whatever the worker sent.
  for (const field of out.plan.fields) {
    const topic = field.type === "file" ? null : sensitiveTopic(field.label);
    if (topic && field.answerSource !== "human") {
      Object.assign(field, { status: "sensitive", value: null, factKeys: [], answerSource: "human", note: `Asks about ${topic}: only Walid answers this.` });
    }
  }
  const browserCapable = out.plan.inspected && ["greenhouse", "lever", "mock_ats"].includes(out.plan.adapter);
  await ctx.client.query(`UPDATE applications SET form_plan = $2, lane = $3, application_url = COALESCE($4, application_url) WHERE id = $1`, [
    applicationId,
    JSON.stringify(out.plan),
    browserCapable ? "browser" : "human",
    out.plan.applicationUrl || null,
  ]);
  await recordApplicationEvent(ctx.client, applicationId, "form_inspected", "application_operator", {
    adapter: out.plan.adapter,
    fields: out.plan.fields.length,
    drafted: out.drafted,
    needsHuman: out.plan.fields.filter((f) => f.status === "needs_human" || f.status === "sensitive").length,
  });
  return { fields: out.plan.fields.length, drafted: out.drafted, lane: browserCapable ? "browser" : "human" };
}

const BLOCKER_KIND: Record<NonNullable<BrowserResult["blocker"]>["kind"], HumanActionKind> = {
  captcha: "captcha",
  mfa: "mfa",
  sign_in_required: "sign_in_required",
  account_creation: "account_creation",
  browser_permission: "browser_permission",
  unsupported_form: "unsupported_form",
  page_error: "unsupported_form",
};

const BLOCKER_ACTION: Record<HumanActionKind, string> = {
  captcha: "Complete the CAPTCHA in the agency's Chrome window yourself. The agency never solves CAPTCHAs.",
  mfa: "Complete the verification step in the agency's Chrome window.",
  sign_in_required: "Sign in to the employer's site in the agency's Chrome window. The agency never handles passwords.",
  account_creation: "Create the account yourself if you want to apply here. The agency never creates accounts.",
  browser_permission: "Respond to the browser permission prompt in the agency's Chrome window.",
  unsupported_form: "Open the application page and complete it by hand using the prepared answers and documents.",
} as Record<HumanActionKind, string>;

async function applyBrowser(ctx: CompletionContext, out: BrowserResult) {
  const { applicationId } = appInput.parse(ctx.task.input);
  const app = await loadApplication(ctx.client, applicationId);
  const stored = { ...out, at: new Date().toISOString() };
  if (out.outcome === "prepared") {
    await ctx.client.query(`UPDATE applications SET browser_result = $2 WHERE id = $1`, [applicationId, JSON.stringify(stored)]);
    if (app.status === "preparing_application") {
      await transitionApplication(ctx.client, { applicationId, to: "ready_for_submission", actor: "browser", set: { last_completed_step: out.lastCompletedStep } });
      await openReadyAction(ctx.client, applicationId, true);
    }
    return { outcome: out.outcome, filled: out.filled.length, uploaded: out.uploaded.length };
  }
  // Blocked: keep the evidence of what happened, clear the result so a retry runs.
  await recordApplicationEvent(ctx.client, applicationId, "browser_blocked", "browser", { ...stored, screenshotPngBase64: undefined });
  await ctx.client.query(`UPDATE applications SET browser_result = NULL WHERE id = $1`, [applicationId]);
  const kind = BLOCKER_KIND[out.blocker?.kind ?? "page_error"];
  if (app.status === "preparing_application") {
    await blockApplication(ctx.client, {
      applicationId,
      kind,
      title: `${kind.replace(/_/g, " ")} on the application form`,
      detail: out.blocker?.detail ?? "The form could not be completed automatically.",
      requiredAction: BLOCKER_ACTION[kind] ?? "Handle the interruption in the agency's Chrome window.",
      resumeInstructions: "Mark this done once handled. The agency re-opens the form, re-fills it and stops before Submit again.",
      resumeToStatus: "preparing_application",
      lastCompletedStep: out.lastCompletedStep,
      actor: "browser",
      taskId: ctx.task.id,
      priority: "high",
    });
  }
  return { outcome: out.outcome, blocker: out.blocker?.kind };
}

const STATUS_FOR_CLASS: Partial<Record<string, ApplicationStatus>> = {
  interview_invitation: "interview_requested",
  positive_response: "employer_responded",
  information_request: "employer_responded",
  rejection: "rejected_by_employer",
};

async function applyClassification(ctx: CompletionContext, out: z.infer<typeof classificationOutputSchema>) {
  const { communicationId } = z.object({ communicationId: z.string().uuid() }).parse(ctx.task.input);
  const model = await executionModel(ctx);
  // Only an application from the supplied list may be linked, and only with
  // deterministic corroboration (same thread, sender domain or employer name).
  const proposed = out.applicationId
    ? (await ctx.client.query<{ id: string; status: ApplicationStatus; job_id: string }>(`SELECT id, status, job_id FROM applications WHERE id::text = $1`, [out.applicationId])).rows[0]
    : undefined;
  const matchMethod = proposed ? await corroborateMatch(ctx.client, communicationId, proposed.id) : null;
  const app = matchMethod ? proposed : undefined;
  await ctx.client.query(`UPDATE communications SET match_method = $2 WHERE id = $1`, [communicationId, matchMethod ?? (proposed ? "uncorroborated" : null)]);
  if (proposed && !matchMethod) {
    await openHumanAction(ctx.client, {
      kind: "communication_review",
      title: "An email could not be matched to an application with confidence",
      detail: `The classifier suggested an application, but nothing in the message confirms it (no shared thread, sender domain or employer name). ${out.matchReason}`,
      priority: "normal",
      dedupeKey: `unmatched:${communicationId}`,
      requiredAction: "Open the message on the Communications page and link it, or archive it.",
    });
  }
  const verifiedBy = app && out.confidence >= 0.8
    ? await handleClassifiedEmail(ctx.client, { communicationId, applicationId: app.id, classification: out.classification, extracted: out.extracted })
    : null;
  if (verifiedBy) return { classification: out.classification, linked: true, statusApplied: "submitted", via: verifiedBy };
  const suggested = STATUS_FOR_CLASS[out.classification] ?? null;
  await ctx.client.query(
    `UPDATE communications SET classification = $2, classification_confidence = $3, classified_by_model = $4, classified_at = now(),
            application_id = $5, job_id = $6, suggested_status = $7, extracted = $8,
            requires_reply = $9
      WHERE id = $1`,
    [communicationId, out.classification, Math.round(out.confidence * 100) / 100, model, app?.id ?? null, app?.job_id ?? null, suggested,
     JSON.stringify({ ...out.extracted, matchReason: out.matchReason }), out.classification === "interview_invitation" || out.classification === "information_request"],
  );
  let applied: string | null = null;
  // Status changes only when the link and the class are both confident, and only
  // for applications the employer actually has. Everything else asks Walid.
  if (app && suggested && out.confidence >= 0.8 && SUBMITTED_STATUSES.includes(app.status)) {
    try {
      await transitionApplication(ctx.client, { applicationId: app.id, to: suggested, actor: "communications_classifier", eventType: "employer_reply", details: { communicationId } });
      applied = suggested;
    } catch {
      applied = null;
    }
  }
  if (app && suggested && !applied) {
    await openHumanAction(ctx.client, {
      kind: "communication_review",
      title: `Employer email may change an application (${out.classification.replace(/_/g, " ")})`,
      detail: `Confidence ${Math.round(out.confidence * 100)}%. ${out.matchReason}`,
      priority: out.classification === "interview_invitation" ? "high" : "normal",
      dedupeKey: `communication:${communicationId}`,
      jobId: app.job_id,
      applicationId: app.id,
      requiredAction: `Read the email and update the application if it is right (suggested: ${suggested.replace(/_/g, " ")}).`,
    });
  } else if (out.classification === "interview_invitation" && !(app && out.confidence >= 0.8)) {
    // A linked, confident invitation already has its own scheduling action.
    await openHumanAction(ctx.client, {
      kind: "communication_review",
      title: "Interview invitation received",
      detail: `${out.matchReason}${out.extracted.proposedTimes.length ? ` Proposed: ${out.extracted.proposedTimes.join("; ")}` : ""}`,
      priority: "high",
      dedupeKey: `communication:${communicationId}`,
      jobId: app?.job_id ?? null,
      applicationId: app?.id ?? null,
      requiredAction: "Reply to the employer yourself; a draft is on the Communications page.",
    });
  }
  if (out.followUpDraft) {
    await ctx.client.query(
      `INSERT INTO communications (application_id, job_id, channel, direction, status, subject, body, source, in_reply_to_id)
       VALUES ($1, $2, 'email', 'outbound', 'draft', $3, $4, 'agent_draft', $5)`,
      [app?.id ?? null, app?.job_id ?? null, out.followUpDraft.subject.slice(0, 300), out.followUpDraft.body.slice(0, 5000), communicationId],
    );
  }
  return { classification: out.classification, linked: Boolean(app), statusApplied: applied };
}

async function applyScouting(ctx: CompletionContext, out: z.infer<typeof scoutingTaskOutputSchema>) {
  const agent = ctx.task.agent_key;
  let added = 0;
  let activated = 0;
  let implausible = 0;
  let capped = 0;
  for (const s of out.suggestions.slice(0, 20)) {
    if (!isPlausibleEmployerName(s.employerName)) {
      implausible += 1;
      continue;
    }
    const normalized = normalizeEmployer(s.employerName);
    if (!normalized) continue;
    const exists = await ctx.client.query(`SELECT 1 FROM employer_watchlist WHERE normalized_name = $1`, [normalized]);
    if (exists.rows[0]) continue;
    let sourceId: string | null = null;
    let note = s.detection.note;
    const verified = Boolean(s.detection.verified && s.detection.adapter && s.detection.boardToken);
    const allowed = verified ? await activationAllowed(ctx.client) : null;
    if (allowed && !allowed.ok) {
      capped += 1;
      note = `${note} Verified, but not switched on: ${allowed.reason}. Activate it on the Watchlist page to start reading it.`;
    }
    if (verified && allowed?.ok) {
      sourceId =
        (
          await ctx.client.query<{ id: string }>(
            `INSERT INTO discovery_sources (adapter, board_token, display_name, origin) VALUES ($1, $2, $3, 'scouting')
             ON CONFLICT (adapter, board_token) DO UPDATE SET display_name = discovery_sources.display_name RETURNING id`,
            [s.detection.adapter, s.detection.boardToken, s.employerName.slice(0, 200)],
          )
        ).rows[0]?.id ?? null;
      if (sourceId) activated += 1;
    }
    await ctx.client.query(
      `INSERT INTO employer_watchlist (employer_name, normalized_name, careers_url, website, sector, category_hints, region, reason, origin,
                                       suggested_by_agent, status, detected_adapter, detected_board_token, discovery_source_id, last_checked_at, check_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'recruiter_suggested', $9, $10, $11, $12, $13, now(), $14)`,
      [s.employerName.slice(0, 200), normalized, s.careersUrl, s.website, s.sector, [], s.region, s.reason.slice(0, 1000), agent,
       sourceId ? "active" : s.careersUrl || verified ? "proposed" : "unsupported", s.detection.adapter, s.detection.boardToken, sourceId, note.slice(0, 500)],
    );
    added += 1;
  }
  return { suggested: out.suggestions.length, added, activated, capped, implausible };
}

export async function applyPipelineResult(ctx: CompletionContext, output: unknown): Promise<unknown> {
  switch (ctx.task.kind) {
    case "employer_research":
      return applyResearch(ctx, output as z.infer<typeof researchTaskOutputSchema>);
    case "resume_generation":
      return applyResume(ctx, output as z.infer<typeof resumeTaskOutputSchema>);
    case "cover_letter_generation":
      return applyCoverLetter(ctx, output as z.infer<typeof coverLetterTaskOutputSchema>);
    case "document_qa":
      return applyQa(ctx, output as z.infer<typeof qaTaskOutputSchema>);
    case "application_preparation":
      return applyPreparation(ctx, output as z.infer<typeof preparationTaskOutputSchema>);
    case "browser_preparation":
      return applyBrowser(ctx, output as BrowserResult);
    case "communication_classification":
      return applyClassification(ctx, output as z.infer<typeof classificationOutputSchema>);
    case "employer_scouting":
      return applyScouting(ctx, output as z.infer<typeof scoutingTaskOutputSchema>);
    default: {
      const result = await applyAutonomyResult(ctx, output);
      if (result === undefined) throw new Error(`No result writer for ${ctx.task.kind}`);
      return result;
    }
  }
}
