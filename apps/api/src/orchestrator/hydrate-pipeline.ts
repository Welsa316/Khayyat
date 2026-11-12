import { getFlags, type Queryable } from "@ra/database";
import {
  browserTaskInputSchema,
  classificationInputSchema,
  coverLetterInputSchema,
  formPlanSchema,
  preparationTaskHydratedSchema,
  qaTaskInputSchema,
  researchTaskInputSchema,
  resumeInputSchema,
  scoutingInputSchema,
  type ResumeContent,
  type TaskKind,
} from "@ra/shared";
import { z } from "zod";
import { loadPackage, otherEmployers } from "./apply-pipeline.js";
import { hydrateAutonomyInput } from "./autonomy.js";
import { loadCategories } from "./context.js";
import { contactBlock, loadApplication, loadDocumentContext, loadFacts, loadJobBrief, toQaFacts } from "./document-context.js";

const appRef = z.object({ applicationId: z.string().uuid() });

const BOARD_PAGE: Record<string, (token: string) => string> = {
  greenhouse: (t) => `https://boards.greenhouse.io/${t}`,
  lever: (t) => `https://jobs.lever.co/${t}`,
  ashby: (t) => `https://jobs.ashbyhq.com/${t}`,
  smartrecruiters: (t) => `https://jobs.smartrecruiters.com/${t}`,
  workable: (t) => `https://apply.workable.com/${t}/`,
};

async function postingRef(db: Queryable, jobId: string) {
  const { rows } = await db.query<{ adapter: string; board_token: string; source_job_id: string; source_url: string }>(
    `SELECT s.adapter, s.board_token, p.source_job_id, p.source_url
       FROM job_postings p JOIN discovery_sources s ON s.id = p.source_id
      WHERE p.job_id = $1
      ORDER BY p.is_active DESC, CASE s.adapter WHEN 'greenhouse' THEN 0 WHEN 'lever' THEN 1 ELSE 2 END, p.last_seen_at DESC
      LIMIT 1`,
    [jobId],
  );
  const r = rows[0];
  return r ? { adapter: r.adapter, boardToken: r.board_token, sourceJobId: r.source_job_id, sourceUrl: r.source_url } : null;
}

async function hydrateScouting(db: Queryable, raw: unknown) {
  const { categoryKey } = z.object({ categoryKey: z.string() }).parse(raw);
  const category = (await loadCategories(db)).find((c) => c.key === categoryKey);
  if (!category) throw new Error(`Unknown category ${categoryKey}`);
  const tracked = await db.query<{ name: string }>(
    `SELECT employer_name AS name FROM employer_watchlist UNION SELECT display_name FROM discovery_sources ORDER BY 1 LIMIT 400`,
  );
  return scoutingInputSchema.parse({
    categoryKey,
    categoryLabel: category.label,
    evaluationStandard: category.evaluation_standard,
    searchRegions: category.search_regions.length ? category.search_regions : ["Greater New Orleans", "US remote (Louisiana eligible)"],
    alreadyTracked: tracked.rows.map((r) => r.name),
    maxSuggestions: 8,
  });
}

async function hydrateResearch(db: Queryable, raw: unknown) {
  const { applicationId } = appRef.parse(raw);
  const app = await loadApplication(db, applicationId);
  const job = await loadJobBrief(db, app.job_id);
  const posting = await postingRef(db, app.job_id);
  const employer = (await db.query<{ website: string | null; careers_url: string | null }>(`SELECT website, careers_url FROM employers WHERE id = $1`, [job.employerId])).rows[0];
  const watch = (await db.query<{ website: string | null; careers_url: string | null }>(
    `SELECT w.website, w.careers_url FROM employer_watchlist w JOIN employers e ON e.normalized_name = w.normalized_name WHERE e.id = $1`,
    [job.employerId],
  )).rows[0];
  const others = await db.query<{ title: string; location_text: string | null }>(
    `SELECT title, location_text FROM jobs WHERE employer_id = $1 AND is_active AND id <> $2 ORDER BY last_seen_at DESC LIMIT 25`,
    [job.employerId, job.jobId],
  );
  const urls = [
    employer?.website ?? watch?.website,
    employer?.careers_url ?? watch?.careers_url,
    posting && BOARD_PAGE[posting.adapter] ? BOARD_PAGE[posting.adapter]!(posting.boardToken) : null,
    job.sourceUrl,
  ].filter((u): u is string => Boolean(u && /^https:\/\//.test(u)));
  return researchTaskInputSchema.parse({
    applicationId,
    urls: [...new Set(urls)].slice(0, 4),
    agentInput: {
      employer: job.employer,
      job: { title: job.title, locationText: job.locationText, description: job.description, sourceUrl: job.sourceUrl },
      otherOpenRoles: others.rows.map((r) => ({ title: r.title, locationText: r.location_text })),
      atsAdapter: posting?.adapter ?? null,
    },
  });
}

async function hydrateResume(db: Queryable, raw: unknown) {
  const { applicationId } = appRef.parse(raw);
  const { profileVersionId: _ignored, ...context } = await loadDocumentContext(db, applicationId);
  return resumeInputSchema.parse(context);
}

async function latestResume(db: Queryable, applicationId: string): Promise<ResumeContent> {
  const { rows } = await db.query<{ structured_content: ResumeContent }>(
    `SELECT structured_content FROM document_versions WHERE application_id = $1 AND kind = 'tailored_resume' ORDER BY version DESC LIMIT 1`,
    [applicationId],
  );
  if (!rows[0]) throw new Error("No resume has been generated for this application yet.");
  return rows[0].structured_content;
}

async function hydrateCoverLetter(db: Queryable, raw: unknown) {
  const { applicationId } = appRef.parse(raw);
  const { profileVersionId: _ignored, ...context } = await loadDocumentContext(db, applicationId);
  const flags = await getFlags(db);
  return coverLetterInputSchema.parse({ ...context, mode: flags.cover_letter_mode === "always" ? "always" : "when_useful", resume: await latestResume(db, applicationId) });
}

async function hydrateQa(db: Queryable, raw: unknown) {
  const { applicationId } = appRef.parse(raw);
  const app = await loadApplication(db, applicationId);
  const job = await loadJobBrief(db, app.job_id);
  const facts = await loadFacts(db, app.candidate_id);
  const pkg = await loadPackage(db, applicationId);
  if (!pkg.resume) throw new Error("No pending resume to review.");
  return qaTaskInputSchema.parse({
    applicationId,
    job: { jobId: job.jobId, title: job.title, employer: job.employer, required: job.required, preferred: job.preferred },
    contact: contactBlock(facts),
    resume: { documentId: pkg.resume.id, content: pkg.resume.content, extractedText: pkg.resume.extractedText, pageCount: pkg.resume.pageCount },
    coverLetter: pkg.coverLetter ? { documentId: pkg.coverLetter.id, content: pkg.coverLetter.content, extractedText: pkg.coverLetter.extractedText } : null,
    prohibitedClaims: facts.filter((f) => f.prohibited).map((f) => f.statement),
    facts: toQaFacts(facts),
    otherEmployers: await otherEmployers(db, applicationId),
  });
}

async function passedDocuments(db: Queryable, applicationId: string, name: string) {
  const { rows } = await db.query<{ id: string; kind: "tailored_resume" | "cover_letter" }>(
    `SELECT DISTINCT ON (kind) id, kind FROM document_versions
      WHERE application_id = $1 AND kind IN ('tailored_resume', 'cover_letter') AND qa_status = 'passed'
      ORDER BY kind, version DESC`,
    [applicationId],
  );
  const base = name.replace(/[^A-Za-z]+/g, "_").replace(/^_|_$/g, "");
  return rows.map((r) => ({ documentId: r.id, kind: r.kind, fileName: `${base}_${r.kind === "tailored_resume" ? "Resume" : "Cover_Letter"}.pdf` }));
}

async function hydratePreparation(db: Queryable, raw: unknown) {
  const { applicationId } = appRef.parse(raw);
  const app = await loadApplication(db, applicationId);
  const job = await loadJobBrief(db, app.job_id);
  const facts = await loadFacts(db, app.candidate_id);
  const context = await loadDocumentContext(db, applicationId);
  const answerFacts = facts
    .filter((f) => f.status === "confirmed" && !f.prohibited)
    .map((f) => ({ key: f.fact_key, category: f.category, subject: f.subject, statement: f.statement, periodText: f.period_text }));
  return preparationTaskHydratedSchema.parse({
    applicationId,
    applicationUrl: app.application_url ?? job.sourceUrl,
    posting: await postingRef(db, app.job_id),
    answerFacts,
    documents: await passedDocuments(db, applicationId, context.contact.name),
    draftInput: {
      job: { title: job.title, employer: job.employer, description: job.description },
      research: context.research,
      facts: context.facts,
      prohibitedClaims: context.prohibitedClaims,
    },
  });
}

async function hydrateBrowser(db: Queryable, raw: unknown) {
  const { applicationId } = appRef.parse(raw);
  const app = await loadApplication(db, applicationId);
  const plan = formPlanSchema.parse(app.form_plan);
  const facts = await loadFacts(db, app.candidate_id);
  return browserTaskInputSchema.parse({
    applicationId,
    applicationUrl: plan.applicationUrl || app.application_url,
    plan,
    documents: await passedDocuments(db, applicationId, contactBlock(facts).name),
  });
}

async function hydrateClassification(db: Queryable, raw: unknown) {
  const { communicationId } = z.object({ communicationId: z.string().uuid() }).parse(raw);
  const msg = (
    await db.query<{ from_address: string | null; subject: string | null; occurred_at: Date; body: string | null }>(
      `SELECT from_address, subject, occurred_at, body FROM communications WHERE id = $1`,
      [communicationId],
    )
  ).rows[0];
  if (!msg) throw new Error("Communication not found.");
  const apps = await db.query<{ id: string; employer: string; title: string; status: string }>(
    `SELECT a.id, e.name AS employer, j.title, a.status FROM applications a
       JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = a.employer_id
      WHERE a.status NOT IN ('withdrawn', 'rejected') ORDER BY a.updated_at DESC LIMIT 60`,
  );
  const body = msg.body ?? "";
  return classificationInputSchema.parse({
    communicationId,
    message: { from: msg.from_address, subject: msg.subject, receivedAt: msg.occurred_at.toISOString(), body: body.length > 8000 ? `${body.slice(0, 8000)}\n…[truncated]` : body },
    applications: apps.rows.map((a) => ({ applicationId: a.id, employer: a.employer, title: a.title, status: a.status })),
  });
}

export async function hydratePipelineInput(db: Queryable, kind: TaskKind, stored: unknown, timezone = "America/Chicago"): Promise<unknown> {
  switch (kind) {
    case "employer_scouting":
      return hydrateScouting(db, stored);
    case "employer_research":
      return hydrateResearch(db, stored);
    case "resume_generation":
      return hydrateResume(db, stored);
    case "cover_letter_generation":
      return hydrateCoverLetter(db, stored);
    case "document_qa":
      return hydrateQa(db, stored);
    case "application_preparation":
      return hydratePreparation(db, stored);
    case "browser_preparation":
      return hydrateBrowser(db, stored);
    case "communication_classification":
      return hydrateClassification(db, stored);
    default: {
      const input = await hydrateAutonomyInput(db, kind, stored, timezone);
      if (input === undefined) throw new Error(`No hydration for ${kind}`);
      return input;
    }
  }
}
