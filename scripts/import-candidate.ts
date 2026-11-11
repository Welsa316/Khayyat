// Import the Candidate Truth File into PostgreSQL.
//
//   DATABASE_URL=... npm run candidate:import
//   (optional) CANDIDATE_SOURCE_DIR=~/Documents/JobSearch/_source-of-truth
//
// Reads Walid's own canonical documents at runtime — nothing personal is
// committed to the repository. Documents are stored verbatim and versioned by
// SHA-256; structured rows are re-derived from the current truth file.
// Attributes edited in the dashboard are never overwritten by a re-import.

import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPool, withTransaction, type DbClient } from "@ra/database";
import { parseApplicationPreferences, parseCareerTruthFile, sha256 } from "@ra/document-engine";

const sourceDir = process.env.CANDIDATE_SOURCE_DIR ?? path.join(os.homedir(), "Documents/JobSearch/_source-of-truth");
const preferencesPath = process.env.CANDIDATE_PREFERENCES ?? path.join(path.dirname(sourceDir), "APPLICATION-PREFERENCES.md");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

// From the daily-job-search-prep task's GEOGRAPHY rule.
const LOCATION_DEFAULTS: { kind: string; place: string }[] = [
  ...["Kenner", "Metairie", "Elmwood", "Harahan", "New Orleans", "Jefferson Parish"].map((place) => ({ kind: "primary_metro", place })),
  { kind: "us_remote", place: "United States (remote)" },
  { kind: "secondary_commute", place: "Southeast Louisiana — state the real distance (Baton Rouge ≈ 80 mi each way)" },
];

interface SourceDoc {
  kind: "career_truth" | "application_preferences" | "ats_rules" | "operating_manual" | "master_resume";
  label: string;
  path: string;
  content: string;
}

async function loadDocuments(): Promise<SourceDoc[]> {
  const files = await readdir(sourceDir);
  const docs: SourceDoc[] = [];
  const add = async (kind: SourceDoc["kind"], file: string, label = path.basename(file, ".md")) => {
    const full = path.isAbsolute(file) ? file : path.join(sourceDir, file);
    docs.push({ kind, label, path: full, content: await readFile(full, "utf8") });
  };
  if (!files.includes("WALID-CAREER-SOURCE-OF-TRUTH.md")) throw new Error(`WALID-CAREER-SOURCE-OF-TRUTH.md not found in ${sourceDir}`);
  await add("career_truth", "WALID-CAREER-SOURCE-OF-TRUTH.md");
  if (files.includes("ATS-AUTOMATED-SCREENING-RULES.md")) await add("ats_rules", "ATS-AUTOMATED-SCREENING-RULES.md");
  if (files.includes("CLAUDE-JOB-SEARCH-OPERATING-MANUAL.md")) await add("operating_manual", "CLAUDE-JOB-SEARCH-OPERATING-MANUAL.md");
  for (const file of files.filter((f) => /^MASTER-RESUME-.+\.md$/.test(f)).sort()) await add("master_resume", file);
  await add("application_preferences", preferencesPath);
  return docs;
}

async function storeDocument(client: DbClient, candidateId: string, doc: SourceDoc): Promise<{ id: string; changed: boolean }> {
  const hash = sha256(doc.content);
  const current = await client.query<{ id: string; sha256: string }>(
    `SELECT id, sha256 FROM candidate_source_documents WHERE candidate_id = $1 AND label = $2 AND is_current`,
    [candidateId, doc.label],
  );
  if (current.rows[0]?.sha256 === hash) return { id: current.rows[0].id, changed: false };
  await client.query(`UPDATE candidate_source_documents SET is_current = false WHERE candidate_id = $1 AND label = $2`, [candidateId, doc.label]);
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO candidate_source_documents (candidate_id, kind, label, source_path, sha256, content, is_current)
     VALUES ($1, $2, $3, $4, $5, $6, true)
     ON CONFLICT (candidate_id, label, sha256) DO UPDATE SET is_current = true, imported_at = now()
     RETURNING id`,
    [candidateId, doc.kind, doc.label, doc.path, hash, doc.content],
  );
  if (doc.kind === "master_resume") {
    // Master resumes are also the version-1..n roots of every tailored resume.
    await client.query(
      `INSERT INTO document_versions (candidate_id, job_id, kind, label, version, content_md, content_sha256, origin)
       SELECT $1, NULL, 'master_resume', $2, COALESCE(MAX(version), 0) + 1, $3, $4, 'imported'
         FROM document_versions WHERE candidate_id = $1 AND job_id IS NULL AND label = $2
       ON CONFLICT DO NOTHING`,
      [candidateId, doc.label, doc.content, hash],
    );
  }
  return { id: rows[0]!.id, changed: true };
}

async function upsertSkill(client: DbClient, name: string, category: string | null): Promise<string> {
  const normalized = name.toLowerCase().replace(/\s+/g, " ").trim();
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO skills (name, normalized_name, category) VALUES ($1, $2, $3)
     ON CONFLICT (normalized_name) DO UPDATE SET category = COALESCE(skills.category, EXCLUDED.category)
     RETURNING id`,
    [name, normalized, category],
  );
  return rows[0]!.id;
}

function parseLongDate(text: string | null): string | null {
  if (!text) return null;
  const d = new Date(`${text} 12:00:00 UTC`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

const db = createPool(url, { max: 2 });
try {
  const docs = await loadDocuments();
  const truthDoc = docs.find((d) => d.kind === "career_truth")!;
  const prefsDoc = docs.find((d) => d.kind === "application_preferences")!;
  const truth = parseCareerTruthFile(truthDoc.content);
  const prefs = parseApplicationPreferences(prefsDoc.content);
  const profile = truth.profile;
  if (!profile.fullName) throw new Error("Could not find **Name:** in the truth file's Core profile.");

  const summary = await withTransaction(db, async (client) => {
    const existing = await client.query<{ id: string }>(`SELECT id FROM candidates WHERE is_primary`);
    const values = [
      profile.fullName, profile.email, profile.phone, profile.streetAddress, profile.city, profile.region,
      profile.postalCode, profile.portfolioUrl, profile.githubUrl, profile.linkedinUrl,
    ];
    const candidateId = existing.rows[0]
      ? (
          await client.query<{ id: string }>(
            `UPDATE candidates SET full_name = $2, email = $3, phone = $4, street_address = $5, city = $6, region = $7,
                    postal_code = $8, portfolio_url = $9, github_url = $10, linkedin_url = $11
              WHERE id = $1 RETURNING id`,
            [existing.rows[0].id, ...values],
          )
        ).rows[0]!.id
      : (
          await client.query<{ id: string }>(
            `INSERT INTO candidates (full_name, email, phone, street_address, city, region, postal_code, portfolio_url, github_url, linkedin_url)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
            values,
          )
        ).rows[0]!.id;

    const stored: Record<string, { id: string; changed: boolean }> = {};
    for (const doc of docs) stored[doc.label] = await storeDocument(client, candidateId, doc);
    const truthDocId = stored[truthDoc.label]!.id;

    // Projects and their stacks (re-derived; projects removed from the truth file are removed here).
    const slugs: string[] = [];
    for (const [index, p] of truth.projects.entries()) {
      slugs.push(p.slug);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO projects (candidate_id, slug, name, section, classification, ownership, status, resume_priority,
                               evidence_labels, summary, safe_claims, prohibited_claims, source_document_id, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (candidate_id, slug) DO UPDATE SET name = EXCLUDED.name, section = EXCLUDED.section,
           classification = EXCLUDED.classification, ownership = EXCLUDED.ownership, status = EXCLUDED.status,
           resume_priority = EXCLUDED.resume_priority, evidence_labels = EXCLUDED.evidence_labels, summary = EXCLUDED.summary,
           safe_claims = EXCLUDED.safe_claims, prohibited_claims = EXCLUDED.prohibited_claims,
           source_document_id = EXCLUDED.source_document_id, sort_order = EXCLUDED.sort_order
         RETURNING id`,
        [candidateId, p.slug, p.name, p.section, p.classification, p.ownership, p.status, p.resumePriority,
         p.evidenceLabels, p.summary, p.safeClaims, p.prohibitedClaims, truthDocId, index],
      );
      const projectId = rows[0]!.id;
      await client.query(`DELETE FROM project_skills WHERE project_id = $1`, [projectId]);
      for (const item of p.stack) {
        const skillId = await upsertSkill(client, item.name, null);
        await client.query(`INSERT INTO project_skills (project_id, skill_id, layer) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [projectId, skillId, item.layer]);
      }
    }
    await client.query(`DELETE FROM projects WHERE candidate_id = $1 AND NOT (slug = ANY($2::text[]))`, [candidateId, slugs]);

    // Skill inventory (§12): strongly supported vs platform exposure.
    await client.query(`DELETE FROM candidate_skills WHERE candidate_id = $1`, [candidateId]);
    for (const s of truth.skills) {
      const skillId = await upsertSkill(client, s.name, s.group);
      await client.query(
        `INSERT INTO candidate_skills (candidate_id, skill_id, support_level, group_label) VALUES ($1, $2, $3, $4)
         ON CONFLICT (candidate_id, skill_id) DO NOTHING`,
        [candidateId, skillId, s.supportLevel, s.group],
      );
    }

    // Education (§1 + confirmed dates in APPLICATION-PREFERENCES.md).
    if (profile.education) {
      await client.query(
        `INSERT INTO education (candidate_id, institution, degree, field_of_study, start_date, end_date, gpa, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'completed')
         ON CONFLICT (candidate_id, institution, degree) DO UPDATE SET field_of_study = EXCLUDED.field_of_study,
           start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, gpa = EXCLUDED.gpa`,
        [candidateId, profile.education.institution, profile.education.degree, profile.education.fieldOfStudy,
         parseLongDate(prefs.educationStart), parseLongDate(prefs.graduationDate), profile.education.gpa],
      );
    }

    // Employment history — only what the documents state; dates the truth file
    // marks as unverified (§16) stay as the candidate's own wording.
    const venasity = truth.projects.find((p) => /venasity/i.test(p.name));
    const employment = [
      prefs.freelanceHeading && {
        organization: "Independent (paid client work)",
        title: prefs.freelanceHeading.replace(/\s*\(.*\)\s*$/, ""),
        type: "freelance",
        period: /\((.+)\)/.exec(prefs.freelanceHeading)?.[1] ?? null,
        labels: ["USER-CONFIRMED"],
        note: "Heading wording is mandated by APPLICATION-PREFERENCES.md; exact start month is an open verification item (truth file §16).",
      },
      venasity && {
        organization: venasity.name,
        title: "Co-founder",
        type: "co_founder",
        period: null,
        labels: venasity.evidenceLabels,
        note: "COLLABORATIVE (co-founded) — never claim sole ownership, the Spring Boot backend or the tenancy architecture.",
      },
      truth.sections.some((s) => /tutoring/i.test(s.title)) && {
        organization: "SAHA / Kumon",
        title: "Tutor (K-12 math, science, computer science, test prep)",
        type: "tutoring",
        period: "long-running",
        labels: ["USER-CONFIRMED"],
        note: "Exact dates not recorded in the truth file. Use the ACT/HSPT metric only if Walid can defend how it was measured.",
      },
    ].filter(Boolean) as { organization: string; title: string; type: string; period: string | null; labels: string[]; note: string }[];
    await client.query(`DELETE FROM employment_history WHERE candidate_id = $1`, [candidateId]);
    for (const [index, e] of employment.entries()) {
      await client.query(
        `INSERT INTO employment_history (candidate_id, organization, title, employment_type, period_text, evidence_labels,
                                         verification_note, source_document_id, sort_order, is_current)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [candidateId, e.organization, e.title, e.type, e.period, e.labels, e.note, truthDocId, index, e.type !== "tutoring"],
      );
    }

    // Knockout attributes. Existing rows win: the dashboard is where they are corrected.
    const answer = (prefix: string) => Object.entries(prefs.standingAnswers).find(([k]) => k.startsWith(prefix))?.[1] ?? null;
    const workAuth = answer("Work authorization");
    const license = answer("Valid driver's license");
    const attributes: { key: string; value: string | null; status: string; note: string }[] = [
      { key: "us_citizen", value: profile.citizenship, status: profile.citizenship ? "confirmed" : "unknown", note: "Truth file §1" },
      { key: "work_authorization", value: workAuth ? "Authorized to work in the US" : null, status: workAuth ? "confirmed" : "unknown", note: "APPLICATION-PREFERENCES.md standing answers" },
      { key: "sponsorship_required", value: workAuth && /sponsorship needed:\*\*\s*no/i.test(workAuth) ? "No" : null, status: workAuth && /sponsorship needed:\*\*\s*no/i.test(workAuth) ? "confirmed" : "unknown", note: "APPLICATION-PREFERENCES.md standing answers" },
      { key: "drivers_license", value: null, status: license && !/unanswered/i.test(license) ? "confirmed" : "unknown", note: "APPLICATION-PREFERENCES.md: still unanswered — never assume" },
      { key: "security_clearance", value: "None held (U.S. citizen, able to obtain)", status: "confirmed", note: "daily-job-search-prep audit rule: never claim an active clearance" },
      { key: "background_check", value: answer("Background check") ? "Willing" : null, status: answer("Background check") ? "confirmed" : "unknown", note: "APPLICATION-PREFERENCES.md standing answers" },
      { key: "credit_check", value: answer("Credit check") ? "Willing" : null, status: answer("Credit check") ? "confirmed" : "unknown", note: "APPLICATION-PREFERENCES.md standing answers" },
      { key: "age_18_plus", value: answer("Age") ? "Yes" : null, status: answer("Age") ? "confirmed" : "unknown", note: "APPLICATION-PREFERENCES.md standing answers" },
      { key: "paid_experience", value: "Under ~1 year overall paid professional experience", status: "confirmed", note: "ATS-AUTOMATED-SCREENING-RULES.md §10" },
      { key: "graduation", value: prefs.graduationDate ?? profile.education?.endText ?? null, status: prefs.graduationDate || profile.education?.endText ? "confirmed" : "unknown", note: "Truth file §1 / APPLICATION-PREFERENCES.md" },
    ];
    for (const a of attributes) {
      await client.query(
        `INSERT INTO candidate_attributes (candidate_id, key, value, status, note) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (candidate_id, key) DO NOTHING`,
        [candidateId, a.key, a.value, a.status, a.note],
      );
    }
    for (const loc of LOCATION_DEFAULTS) {
      await client.query(
        `INSERT INTO location_preferences (candidate_id, kind, place) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [candidateId, loc.kind, loc.place],
      );
    }
    await client.query(
      `INSERT INTO audit_log (actor_type, action, entity_type, entity_id, details) VALUES ('user', 'candidate.imported', 'candidate', $1, $2)`,
      [candidateId, JSON.stringify({ documents: Object.fromEntries(Object.entries(stored).map(([k, v]) => [k, v.changed ? "new version" : "unchanged"])) })],
    );
    return { stored, projects: truth.projects.length, skills: truth.skills.length, employment: employment.length };
  });

  console.log(`Imported truth file (last updated ${truth.lastUpdated ?? "unknown"}):`);
  for (const [label, s] of Object.entries(summary.stored)) console.log(`  ${s.changed ? "new version" : "unchanged  "}  ${label}`);
  console.log(`  ${summary.projects} projects, ${summary.skills} inventory skills, ${summary.employment} employment entries`);
} finally {
  await db.end();
}
