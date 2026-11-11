import type { Queryable } from "@ra/database";
import { citableFacts, type QaFact } from "@ra/document-engine";
import { formatSalary, type CitableFact, type ContactBlock, type DocumentContext, type JobBrief } from "@ra/shared";

// Everything a document agent sees is assembled here, at claim time, from the
// database: the job, the audit, the employer brief, and the verified facts.
// Agents never receive unverified or prohibited facts as citable material.

const DESCRIPTION_MAX = 9_000;

export interface FactRow {
  fact_key: string;
  category: string;
  subject: string | null;
  statement: string;
  status: "confirmed" | "inferred" | "unverified";
  resume_safe: boolean;
  prohibited: boolean;
  period_text: string | null;
}

export interface ApplicationRow {
  id: string;
  candidate_id: string;
  job_id: string;
  status: string;
  research_id: string | null;
  evaluation_id: string | null;
  document_revisions: number;
  application_url: string | null;
  form_plan: unknown;
  browser_result: unknown;
  browser_prep_approved_at: Date | null;
}

export async function loadApplication(db: Queryable, applicationId: string): Promise<ApplicationRow> {
  const { rows } = await db.query<ApplicationRow>(
    `SELECT id, candidate_id, job_id, status, research_id, evaluation_id, document_revisions, application_url, form_plan,
            browser_result, browser_prep_approved_at
       FROM applications WHERE id = $1`,
    [applicationId],
  );
  if (!rows[0]) throw new Error(`Application ${applicationId} no longer exists.`);
  return rows[0];
}

export async function loadFacts(db: Queryable, candidateId: string): Promise<FactRow[]> {
  return (
    await db.query<FactRow>(
      `SELECT fact_key, category, subject, statement, status, resume_safe, prohibited, period_text
         FROM candidate_facts WHERE candidate_id = $1 ORDER BY sort_order, fact_key`,
      [candidateId],
    )
  ).rows;
}

export function toCitable(rows: FactRow[]): CitableFact[] {
  return citableFacts(rows.map((r) => ({ ...r, resumeSafe: r.resume_safe }))).map((r) => ({
    key: r.fact_key,
    category: r.category,
    subject: r.subject,
    statement: r.statement,
    periodText: r.period_text,
  }));
}

export function toQaFacts(rows: FactRow[]): QaFact[] {
  return rows.map((r) => ({ key: r.fact_key, statement: r.statement, status: r.status, resumeSafe: r.resume_safe, prohibited: r.prohibited, periodText: r.period_text }));
}

export function contactBlock(facts: FactRow[]): ContactBlock {
  const get = (key: string) => facts.find((f) => f.fact_key === key && f.status === "confirmed")?.statement ?? null;
  const name = get("contact.name");
  if (!name) throw new Error("The candidate profile has no confirmed name; import the truth file first.");
  return {
    name,
    location: get("contact.location"),
    phone: get("contact.phone"),
    email: get("contact.email"),
    links: [get("contact.portfolio"), get("contact.linkedin"), get("contact.github")].filter((l): l is string => Boolean(l)),
  };
}

export async function loadJobBrief(db: Queryable, jobId: string): Promise<JobBrief & { categoryKey: string | null; employerId: string; postedAt: Date | null }> {
  const { rows } = await db.query<{
    id: string; title: string; employer: string; employer_id: string; location_text: string | null; workplace_type: string;
    salary_min: number | null; salary_max: number | null; salary_period: string | null; salary_currency: string | null; salary_text: string | null;
    description_text: string | null; source_url: string | null; category_key: string | null; posted_at: Date | null;
  }>(
    `SELECT j.id, j.title, e.name AS employer, e.id AS employer_id, j.location_text, j.workplace_type, j.salary_min, j.salary_max,
            j.salary_period, j.salary_currency, j.salary_text, j.description_text, j.category_key, j.posted_at,
            (SELECT p.source_url FROM job_postings p WHERE p.job_id = j.id ORDER BY p.is_active DESC, p.last_seen_at DESC LIMIT 1) AS source_url
       FROM jobs j JOIN employers e ON e.id = j.employer_id WHERE j.id = $1`,
    [jobId],
  );
  const j = rows[0];
  if (!j) throw new Error(`Job ${jobId} no longer exists.`);
  const reqs = await db.query<{ kind: string; text: string }>(`SELECT kind, text FROM job_requirements WHERE job_id = $1 ORDER BY kind, ordinal`, [jobId]);
  const of = (kind: string) => reqs.rows.filter((r) => r.kind === kind).map((r) => r.text);
  const description = j.description_text ?? "";
  return {
    jobId: j.id,
    title: j.title,
    employer: j.employer,
    employerId: j.employer_id,
    locationText: j.location_text,
    workplaceType: j.workplace_type,
    salaryText: j.salary_text ?? formatSalary({ min: j.salary_min, max: j.salary_max, period: j.salary_period, currency: j.salary_currency }),
    sourceUrl: j.source_url ?? "",
    description: description.length > DESCRIPTION_MAX ? `${description.slice(0, DESCRIPTION_MAX)}\n…[truncated]` : description,
    required: [...of("required"), ...of("knockout")],
    preferred: of("preferred"),
    responsibilities: of("responsibility"),
    categoryKey: j.category_key,
    postedAt: j.posted_at,
  };
}

async function currentDocument(db: Queryable, candidateId: string, kind: string, label: string | null): Promise<string | null> {
  const { rows } = await db.query<{ content: string }>(
    `SELECT content FROM candidate_source_documents
      WHERE candidate_id = $1 AND kind = $2 AND is_current AND ($3::text IS NULL OR label = $3)
      ORDER BY imported_at DESC LIMIT 1`,
    [candidateId, kind, label],
  );
  return rows[0]?.content ?? null;
}

/** QA feedback from the latest failed review, for a revision. */
async function revisionFeedback(db: Queryable, applicationId: string, revision: number): Promise<string[]> {
  if (revision === 0) return [];
  type Finding = { severity: string; issue: string; fix: string | null; location: string | null; document: string };
  const { rows } = await db.query<{ deterministic_findings: Finding[]; model_findings: Finding[] }>(
    `SELECT deterministic_findings, model_findings FROM document_qa_reviews
      WHERE application_id = $1 AND verdict = 'failed' ORDER BY created_at DESC LIMIT 1`,
    [applicationId],
  );
  const review = rows[0];
  if (!review) return [];
  return [...review.deterministic_findings, ...review.model_findings]
    .filter((f) => f.severity !== "minor" || revision > 0)
    .map((f) => `[${f.severity}] ${f.document}${f.location ? ` (${f.location})` : ""}: ${f.issue}${f.fix ? ` Fix: ${f.fix}` : ""}`);
}

export async function loadDocumentContext(db: Queryable, applicationId: string): Promise<DocumentContext & { profileVersionId: string | null }> {
  const app = await loadApplication(db, applicationId);
  const job = await loadJobBrief(db, app.job_id);
  const facts = await loadFacts(db, app.candidate_id);
  const findings = app.evaluation_id
    ? (await db.query<{ kind: string; requirement: string }>(`SELECT kind, requirement FROM evaluation_findings WHERE evaluation_id = $1 ORDER BY kind, ordinal`, [app.evaluation_id])).rows
    : [];
  const evaluationSummary = app.evaluation_id
    ? ((await db.query<{ summary: string }>(`SELECT summary FROM job_evaluations WHERE id = $1`, [app.evaluation_id])).rows[0]?.summary ?? "")
    : "";
  const research = app.research_id
    ? (await db.query<{ summary: string; talking_points: string[] }>(`SELECT summary, talking_points FROM employer_research WHERE id = $1`, [app.research_id])).rows[0]
    : undefined;
  const category = job.categoryKey
    ? (await db.query<{ master_resume_label: string }>(`SELECT master_resume_label FROM job_categories WHERE key = $1`, [job.categoryKey])).rows[0]
    : undefined;
  const profileVersion = (
    await db.query<{ id: string }>(`SELECT id FROM candidate_profile_versions WHERE candidate_id = $1 ORDER BY version DESC LIMIT 1`, [app.candidate_id])
  ).rows[0];
  return {
    applicationId,
    job: {
      jobId: job.jobId, title: job.title, employer: job.employer, locationText: job.locationText, workplaceType: job.workplaceType,
      salaryText: job.salaryText, sourceUrl: job.sourceUrl, description: job.description, required: job.required,
      preferred: job.preferred, responsibilities: job.responsibilities,
    },
    evaluation: {
      confirmed: findings.filter((f) => f.kind === "confirmed_qualification").map((f) => f.requirement),
      transferable: findings.filter((f) => f.kind === "transferable_qualification").map((f) => f.requirement),
      gaps: findings.filter((f) => f.kind === "gap" || f.kind === "hard_disqualifier").map((f) => f.requirement),
      summary: evaluationSummary,
    },
    research: research ? { summary: research.summary, talkingPoints: research.talking_points } : null,
    contact: contactBlock(facts),
    facts: toCitable(facts),
    prohibitedClaims: facts.filter((f) => f.prohibited).map((f) => f.statement),
    masterResume: category ? await currentDocument(db, app.candidate_id, "master_resume", category.master_resume_label) : null,
    atsRules: (await currentDocument(db, app.candidate_id, "ats_rules", null)) ?? "",
    revisionFeedback: await revisionFeedback(db, applicationId, app.document_revisions),
    profileVersionId: profileVersion?.id ?? null,
  };
}
