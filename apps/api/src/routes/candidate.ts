import { audit, type Db } from "@ra/database";
import type { CandidateDto, CategoryDto, FactsDto } from "@ra/shared/api-types";
import { Router } from "express";
import { z } from "zod";
import { generateWorkerToken, hashWorkerToken } from "../auth/worker-auth.js";
import { createFact, deleteFact, editFact } from "../candidate/facts.js";
import { importCandidateDocuments, importRequestSchema } from "../candidate/import.js";
import { loadCategories, primaryCandidateId } from "../orchestrator/context.js";
import { iso } from "./mappers.js";

const money = z.number().min(0).max(1_000_000).nullable();

export function candidateRouter(db: Db): Router {
  const router = Router();

  router.get("/candidate", async (_req, res) => {
    const candidateId = await primaryCandidateId(db);
    const categories: CategoryDto[] = (await loadCategories(db)).map((c) => ({
      key: c.key, label: c.label, description: c.description, evaluationStandard: c.evaluation_standard,
      masterResumeLabel: c.master_resume_label, enabled: c.enabled, minHourlyRate: c.min_hourly_rate,
      minHourlyRateWithMedical: c.min_hourly_rate_with_medical, minAnnualSalaryFullTime: c.min_annual_salary_full_time,
      partTimeMinHourlyWithMedical: c.part_time_min_hourly_with_medical, lightPresenceRelocationFloor: c.light_presence_relocation_floor,
      fullRelocationFloor: c.full_relocation_floor, localOnly: c.local_only, titleIncludePatterns: c.title_include_patterns,
      titleExcludePatterns: c.title_exclude_patterns, preferredAnnualTarget: c.preferred_annual_target,
      flexibleAnnualMinimum: c.flexible_annual_minimum, flexibleMinimumRequiresBenefits: c.flexible_minimum_requires_benefits,
      searchRegions: c.search_regions ?? [], allowUsRemote: c.allow_us_remote,
    }));
    const exclusions = (await db.query(`SELECT id, pattern, kind, reason FROM employer_exclusions ORDER BY kind, pattern`)).rows;
    if (!candidateId) {
      const empty: CandidateDto = { profile: null, sourceDocuments: [], education: [], employment: [], projects: [], skills: [], attributes: [], locations: [], categories, exclusions };
      res.json(empty);
      return;
    }
    const [profile, docs, education, employment, projects, stack, skills, attributes, locations] = await Promise.all([
      db.query(`SELECT * FROM candidates WHERE id = $1`, [candidateId]),
      db.query(`SELECT id, label, kind, sha256, source_path, length(content) AS chars, imported_at FROM candidate_source_documents WHERE candidate_id = $1 AND is_current ORDER BY kind, label`, [candidateId]),
      db.query(`SELECT * FROM education WHERE candidate_id = $1`, [candidateId]),
      db.query(`SELECT * FROM employment_history WHERE candidate_id = $1 ORDER BY sort_order`, [candidateId]),
      db.query(`SELECT * FROM projects WHERE candidate_id = $1 ORDER BY sort_order`, [candidateId]),
      db.query(`SELECT ps.project_id, s.name, ps.layer FROM project_skills ps JOIN skills s ON s.id = ps.skill_id JOIN projects p ON p.id = ps.project_id WHERE p.candidate_id = $1`, [candidateId]),
      db.query(`SELECT s.name, cs.group_label, cs.support_level FROM candidate_skills cs JOIN skills s ON s.id = cs.skill_id WHERE cs.candidate_id = $1 ORDER BY cs.support_level, cs.group_label, s.name`, [candidateId]),
      db.query(`SELECT * FROM candidate_attributes WHERE candidate_id = $1 ORDER BY key`, [candidateId]),
      db.query(`SELECT id, kind, place FROM location_preferences WHERE candidate_id = $1 ORDER BY kind, place`, [candidateId]),
    ]);
    const p = profile.rows[0];
    const dto: CandidateDto = {
      profile: {
        fullName: p.full_name, email: p.email, phone: p.phone, city: p.city, region: p.region, portfolioUrl: p.portfolio_url,
        githubUrl: p.github_url, linkedinUrl: p.linkedin_url, updatedAt: iso(p.updated_at)!,
      },
      sourceDocuments: docs.rows.map((d) => ({ id: d.id, label: d.label, kind: d.kind, sha256: d.sha256, sourcePath: d.source_path, chars: d.chars, importedAt: iso(d.imported_at)! })),
      education: education.rows.map((e) => ({
        institution: e.institution, degree: e.degree, fieldOfStudy: e.field_of_study,
        startDate: e.start_date ? iso(e.start_date)!.slice(0, 10) : null, endDate: e.end_date ? iso(e.end_date)!.slice(0, 10) : null, gpa: e.gpa,
      })),
      employment: employment.rows.map((e) => ({
        organization: e.organization, title: e.title, employmentType: e.employment_type, periodText: e.period_text,
        evidenceLabels: e.evidence_labels, verificationNote: e.verification_note,
      })),
      projects: projects.rows.map((pr) => ({
        slug: pr.slug, name: pr.name, section: pr.section, ownership: pr.ownership, status: pr.status, resumePriority: pr.resume_priority,
        evidenceLabels: pr.evidence_labels, safeClaims: pr.safe_claims, prohibitedClaims: pr.prohibited_claims,
        stack: stack.rows.filter((s) => s.project_id === pr.id).map((s) => ({ name: s.name, layer: s.layer })),
      })),
      skills: skills.rows.map((s) => ({ name: s.name, group: s.group_label, supportLevel: s.support_level })),
      attributes: attributes.rows.map((a) => ({ key: a.key, value: a.value, status: a.status, note: a.note, updatedAt: iso(a.updated_at)! })),
      locations: locations.rows,
      categories,
      exclusions,
    };
    res.json(dto);
  });

  // Truth-file import over HTTPS: the script on the Mac posts the canonical
  // documents; the database itself is never exposed.
  router.post("/candidate/import", async (req, res) => {
    const { documents } = importRequestSchema.parse(req.body);
    const summary = await importCandidateDocuments(db, documents);
    await audit(db, { actorType: "user", action: "candidate.imported", entityType: "candidate", details: summary.documents });
    res.json(summary);
  });

  router.patch("/candidate/attributes/:key", async (req, res) => {
    const key = z.string().regex(/^[a-z_]{2,40}$/).parse(req.params.key);
    const body = z
      .object({ value: z.string().max(200).nullable(), status: z.enum(["confirmed", "unknown", "not_applicable"]), note: z.string().max(500).nullable().optional() })
      .parse(req.body);
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    if (body.status === "confirmed" && !body.value) {
      res.status(400).json({ error: "A confirmed attribute needs a value." });
      return;
    }
    await db.query(
      `INSERT INTO candidate_attributes (candidate_id, key, value, status, note) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (candidate_id, key) DO UPDATE SET value = EXCLUDED.value, status = EXCLUDED.status, note = COALESCE(EXCLUDED.note, candidate_attributes.note)`,
      [candidateId, key, body.value, body.status, body.note ?? null],
    );
    await audit(db, { actorType: "user", action: "candidate.attribute_updated", entityType: "candidate_attribute", entityId: key, details: { status: body.status } });
    res.json({ ok: true });
  });

  // ---- Verified fact store: what every generated document may cite
  router.get("/candidate/facts", async (_req, res) => {
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.json({ profileVersion: null, facts: [], changes: [] } satisfies FactsDto);
      return;
    }
    const [facts, changes, version] = await Promise.all([
      db.query(`SELECT * FROM candidate_facts WHERE candidate_id = $1 ORDER BY category, sort_order, fact_key`, [candidateId]),
      db.query(`SELECT * FROM candidate_fact_changes WHERE candidate_id = $1 ORDER BY id DESC LIMIT 100`, [candidateId]),
      db.query(`SELECT version, fact_count, created_at FROM candidate_profile_versions WHERE candidate_id = $1 ORDER BY version DESC LIMIT 1`, [candidateId]),
    ]);
    const dto: FactsDto = {
      profileVersion: version.rows[0] ? { version: version.rows[0].version, factCount: version.rows[0].fact_count, createdAt: iso(version.rows[0].created_at)! } : null,
      facts: facts.rows.map((f) => ({
        key: f.fact_key, category: f.category, subject: f.subject, statement: f.statement, status: f.status, evidenceLabels: f.evidence_labels,
        source: f.source, resumeSafe: f.resume_safe, prohibited: f.prohibited, periodText: f.period_text, humanEdited: f.human_edited,
        verifiedAt: iso(f.verified_at), updatedAt: iso(f.updated_at)!,
      })),
      changes: changes.rows.map((c) => ({
        id: Number(c.id), factKey: c.fact_key, changeType: c.change_type, before: c.before, after: c.after, actor: c.actor, createdAt: iso(c.created_at)!,
      })),
    };
    res.json(dto);
  });

  const FACT_CATEGORIES = [
    "contact", "education", "employment", "client_project", "personal_project", "collaborative_project", "skill",
    "certification", "accomplishment", "work_authorization", "preference", "other",
  ] as const;

  router.patch("/candidate/facts/:key", async (req, res) => {
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    const key = z.string().max(120).parse(req.params.key);
    const body = z
      .object({
        statement: z.string().min(1).max(2000).optional(),
        status: z.enum(["confirmed", "inferred", "unverified"]).optional(),
        subject: z.string().max(200).nullable().optional(),
        periodText: z.string().max(120).nullable().optional(),
        resumeSafe: z.boolean().optional(),
        prohibited: z.boolean().optional(),
        category: z.enum(FACT_CATEGORIES).optional(),
      })
      .parse(req.body);
    await editFact(db, candidateId, key, body, "walid");
    res.json({ ok: true });
  });

  router.post("/candidate/facts", async (req, res) => {
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    const body = z
      .object({
        category: z.enum(FACT_CATEGORIES),
        subject: z.string().max(200).nullable().default(null),
        statement: z.string().min(1).max(2000),
        status: z.enum(["confirmed", "inferred", "unverified"]).default("unverified"),
        resumeSafe: z.boolean().default(true),
        periodText: z.string().max(120).nullable().default(null),
      })
      .parse(req.body);
    const key = await createFact(db, candidateId, body, "walid");
    res.status(201).json({ key });
  });

  router.delete("/candidate/facts/:key", async (req, res) => {
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    await deleteFact(db, candidateId, z.string().max(120).parse(req.params.key), "walid");
    res.json({ ok: true });
  });

  router.patch("/categories/:key", async (req, res) => {
    const key = z.string().parse(req.params.key);
    const body = z
      .object({
        enabled: z.boolean().optional(),
        minHourlyRate: money.optional(),
        minHourlyRateWithMedical: money.optional(),
        minAnnualSalaryFullTime: money.optional(),
        partTimeMinHourlyWithMedical: money.optional(),
        lightPresenceRelocationFloor: money.optional(),
        fullRelocationFloor: money.optional(),
        titleIncludePatterns: z.array(z.string().min(2).max(60)).max(80).optional(),
        titleExcludePatterns: z.array(z.string().min(2).max(60)).max(80).optional(),
        preferredAnnualTarget: money.optional(),
        flexibleAnnualMinimum: money.optional(),
        flexibleMinimumRequiresBenefits: z.boolean().optional(),
        searchRegions: z.array(z.string().min(2).max(60)).max(40).optional(),
        allowUsRemote: z.boolean().optional(),
      })
      .parse(req.body);
    const columns: [string, unknown][] = [
      ["enabled", body.enabled], ["min_hourly_rate", body.minHourlyRate], ["min_hourly_rate_with_medical", body.minHourlyRateWithMedical],
      ["min_annual_salary_full_time", body.minAnnualSalaryFullTime], ["part_time_min_hourly_with_medical", body.partTimeMinHourlyWithMedical],
      ["light_presence_relocation_floor", body.lightPresenceRelocationFloor], ["full_relocation_floor", body.fullRelocationFloor],
      ["title_include_patterns", body.titleIncludePatterns], ["title_exclude_patterns", body.titleExcludePatterns],
      ["preferred_annual_target", body.preferredAnnualTarget], ["flexible_annual_minimum", body.flexibleAnnualMinimum],
      ["flexible_minimum_requires_benefits", body.flexibleMinimumRequiresBenefits], ["search_regions", body.searchRegions],
      ["allow_us_remote", body.allowUsRemote],
    ];
    const sets = columns.filter(([, v]) => v !== undefined);
    if (!sets.length) {
      res.json({ ok: true });
      return;
    }
    const { rowCount } = await db.query(
      `UPDATE job_categories SET ${sets.map(([c], i) => `${c} = $${i + 2}`).join(", ")} WHERE key = $1`,
      [key, ...sets.map(([, v]) => v)],
    );
    if (!rowCount) {
      res.status(404).json({ error: "Unknown category." });
      return;
    }
    await audit(db, { actorType: "user", action: "category.updated", entityType: "job_category", entityId: key, details: body });
    res.json({ ok: true });
  });

  router.post("/exclusions", async (req, res) => {
    const body = z.object({ pattern: z.string().min(2).max(80), kind: z.enum(["staffing_mill", "aggregator", "other"]), reason: z.string().min(1).max(300) }).parse(req.body);
    try {
      await db.query(`INSERT INTO employer_exclusions (pattern, kind, reason) VALUES (lower($1), $2, $3)`, [body.pattern.trim(), body.kind, body.reason]);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        res.status(409).json({ error: "That employer is already excluded." });
        return;
      }
      throw err;
    }
    await audit(db, { actorType: "user", action: "exclusion.added", details: body });
    res.status(201).json({ ok: true });
  });

  router.delete("/exclusions/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.query(`DELETE FROM employer_exclusions WHERE id = $1`, [id]);
    await audit(db, { actorType: "user", action: "exclusion.removed", entityId: id });
    res.json({ ok: true });
  });

  router.post("/locations", async (req, res) => {
    const body = z.object({ kind: z.enum(["primary_metro", "secondary_commute", "us_remote"]), place: z.string().min(2).max(80) }).parse(req.body);
    const candidateId = await primaryCandidateId(db);
    if (!candidateId) {
      res.status(409).json({ error: "Import the candidate profile first." });
      return;
    }
    await db.query(`INSERT INTO location_preferences (candidate_id, kind, place) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [candidateId, body.kind, body.place.trim()]);
    await audit(db, { actorType: "user", action: "location.added", details: body });
    res.status(201).json({ ok: true });
  });

  router.delete("/locations/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.query(`DELETE FROM location_preferences WHERE id = $1`, [id]);
    await audit(db, { actorType: "user", action: "location.removed", entityId: id });
    res.json({ ok: true });
  });

  // ---- Worker registration: the token is returned exactly once; only its hash is stored.
  router.post("/workers", async (req, res) => {
    const { name } = z.object({ name: z.string().regex(/^[a-z0-9-]{3,40}$/, "lowercase letters, digits and dashes") }).parse(req.body);
    const token = generateWorkerToken();
    try {
      await db.query(`INSERT INTO workers (name, token_hash) VALUES ($1, $2)`, [name, hashWorkerToken(token)]);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        // Re-registering rotates the token (e.g. after the Keychain entry was lost).
        await db.query(`UPDATE workers SET token_hash = $2, revoked_at = NULL WHERE name = $1`, [name, hashWorkerToken(token)]);
      } else throw err;
    }
    await audit(db, { actorType: "user", action: "worker.registered", entityType: "worker", entityId: name });
    res.status(201).json({ name, token });
  });

  router.post("/workers/:id/revoke", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.query(`UPDATE workers SET revoked_at = now() WHERE id = $1`, [id]);
    await audit(db, { actorType: "user", action: "worker.revoked", entityType: "worker", entityId: id });
    res.json({ ok: true });
  });

  return router;
}
