import { buildCandidateSnapshot, describeCompensationRules, describeLocationRules } from "@ra/document-engine";
import type { Queryable } from "@ra/database";
import type { PrescreenConfig } from "@ra/job-scoring";
import type { CandidateDossier } from "@ra/shared";

export interface CategoryRow {
  key: string;
  label: string;
  description: string;
  evaluation_standard: string;
  master_resume_label: string;
  enabled: boolean;
  min_hourly_rate: number | null;
  min_hourly_rate_with_medical: number | null;
  min_annual_salary_full_time: number | null;
  part_time_min_hourly_with_medical: number | null;
  light_presence_relocation_floor: number | null;
  full_relocation_floor: number | null;
  require_medical_for_part_time: boolean;
  allow_us_remote: boolean;
  local_only: boolean;
  title_include_patterns: string[];
  title_exclude_patterns: string[];
  sort_order: number;
  preferred_annual_target: number | null;
  flexible_annual_minimum: number | null;
  flexible_minimum_requires_benefits: boolean;
  search_regions: string[];
}

export async function loadCategories(db: Queryable): Promise<CategoryRow[]> {
  const { rows } = await db.query<CategoryRow>(`SELECT * FROM job_categories ORDER BY sort_order`);
  return rows;
}

export function compensationRulesFor(c: CategoryRow): string {
  return describeCompensationRules({
    minHourlyRate: c.min_hourly_rate,
    minHourlyRateWithMedical: c.min_hourly_rate_with_medical,
    minAnnualSalaryFullTime: c.min_annual_salary_full_time,
    partTimeMinHourlyWithMedical: c.part_time_min_hourly_with_medical,
    lightPresenceRelocationFloor: c.light_presence_relocation_floor,
    fullRelocationFloor: c.full_relocation_floor,
    requireMedicalForPartTime: c.require_medical_for_part_time,
  });
}

export async function primaryCandidateId(db: Queryable): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM candidates WHERE is_primary LIMIT 1`);
  return rows[0]?.id ?? null;
}

async function locationPreferences(db: Queryable, candidateId: string | null) {
  if (!candidateId) return [];
  const { rows } = await db.query<{ kind: string; place: string }>(
    `SELECT kind, place FROM location_preferences WHERE candidate_id = $1 ORDER BY kind, place`,
    [candidateId],
  );
  return rows;
}

export async function loadPrescreenConfig(db: Queryable, freshnessDays: number): Promise<PrescreenConfig> {
  // Sequential on purpose: `db` may be a single transaction client.
  const categories = await loadCategories(db);
  const exclusions = await db.query<{ pattern: string; kind: string }>(`SELECT pattern, kind FROM employer_exclusions`);
  const candidateId = await primaryCandidateId(db);
  const places = await locationPreferences(db, candidateId);
  return {
    categories: categories.map((c) => ({
      key: c.key,
      enabled: c.enabled,
      localOnly: c.local_only,
      includePatterns: c.title_include_patterns,
      excludePatterns: c.title_exclude_patterns,
      minHourlyRate: c.min_hourly_rate,
      minHourlyRateWithMedical: c.min_hourly_rate_with_medical,
      lightPresenceRelocationFloor: c.light_presence_relocation_floor,
      fullRelocationFloor: c.full_relocation_floor,
      sortOrder: c.sort_order,
    })),
    exclusions: exclusions.rows,
    metroPlaces: places.filter((p) => p.kind === "primary_metro").map((p) => p.place),
    homeRegion: { code: "LA", name: "Louisiana" },
    freshnessDays,
    now: new Date().toISOString(),
  };
}

export async function loadCandidateSnapshot(db: Queryable): Promise<string> {
  const candidateId = await primaryCandidateId(db);
  if (!candidateId) throw new Error("No candidate profile imported yet — run npm run candidate:import.");
  const q = (sql: string) => db.query(sql, [candidateId]);
  const [education, employment, skills, projects, attributes] = [
    await q(`SELECT degree, field_of_study, institution, to_char(end_date, 'Mon YYYY') AS end_date, gpa FROM education WHERE candidate_id = $1`),
    await q(`SELECT title, organization, period_text FROM employment_history WHERE candidate_id = $1 ORDER BY sort_order`),
    await q(
      `SELECT s.name, cs.group_label FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id
        WHERE cs.candidate_id = $1 AND cs.support_level = 'strong_recent' ORDER BY cs.group_label, s.name`,
    ),
    await q(`SELECT name, ownership, status, resume_priority FROM projects WHERE candidate_id = $1 ORDER BY sort_order`),
    await q(`SELECT key, value, status FROM candidate_attributes WHERE candidate_id = $1 ORDER BY key`),
  ];
  return buildCandidateSnapshot({
    education: education.rows.map((e) => ({ degree: e.degree, fieldOfStudy: e.field_of_study, institution: e.institution, endDate: e.end_date, gpa: e.gpa })),
    employment: employment.rows.map((e) => ({ title: e.title, organization: e.organization, periodText: e.period_text })),
    strongSkills: skills.rows.map((s) => ({ name: s.name, group: s.group_label })),
    projects: projects.rows.map((p) => ({ name: p.name, ownership: p.ownership, status: p.status, resumePriority: p.resume_priority })),
    attributes: attributes.rows,
  });
}

export async function loadCandidateDossier(db: Queryable): Promise<CandidateDossier> {
  const candidateId = await primaryCandidateId(db);
  if (!candidateId) throw new Error("No candidate profile imported yet — run npm run candidate:import.");
  const docs = await db.query<{ kind: string; content: string }>(
    `SELECT kind, content FROM candidate_source_documents
      WHERE candidate_id = $1 AND is_current AND kind IN ('career_truth', 'ats_rules')`,
    [candidateId],
  );
  const truthFile = docs.rows.find((d) => d.kind === "career_truth")?.content;
  if (!truthFile) throw new Error("The Candidate Truth File has not been imported — run npm run candidate:import.");
  const attributes = await db.query<{ key: string; value: string | null; status: string; note: string | null }>(
    `SELECT key, value, status, note FROM candidate_attributes WHERE candidate_id = $1 ORDER BY key`,
    [candidateId],
  );
  return {
    truthFile,
    atsRules: docs.rows.find((d) => d.kind === "ats_rules")?.content ?? "",
    attributes: attributes.rows,
    locationRules: describeLocationRules(await locationPreferences(db, candidateId)),
  };
}
