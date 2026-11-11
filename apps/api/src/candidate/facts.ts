import { transitionApplication, type DbClient, type Queryable } from "@ra/database";
import type { ApplicationStatus } from "@ra/shared";
import { profileHash, type CandidateFact, type FactCategory } from "@ra/document-engine";

// The verified fact store. Imports refresh facts derived from Walid's
// documents but never overwrite one he edited in the dashboard; every change
// is logged; a new profile version is recorded whenever the citable set
// changes, and each generated document records the version it used.

interface FactRow {
  id: string;
  fact_key: string;
  category: FactCategory;
  subject: string | null;
  statement: string;
  status: CandidateFact["status"];
  evidence_labels: string[];
  source: CandidateFact["source"];
  resume_safe: boolean;
  prohibited: boolean;
  period_text: string | null;
  sort_order: number;
  human_edited: boolean;
  verified_at: Date | null;
  updated_at: Date;
}

const COMPARED = ["category", "subject", "statement", "status", "evidence_labels", "resume_safe", "prohibited", "period_text"] as const;

function asRecord(f: CandidateFact) {
  return {
    category: f.category,
    subject: f.subject,
    statement: f.statement,
    status: f.status,
    evidence_labels: f.evidenceLabels,
    resume_safe: f.resumeSafe,
    prohibited: f.prohibited,
    period_text: f.periodText,
  };
}

function snapshot(row: Pick<FactRow, (typeof COMPARED)[number]>) {
  return Object.fromEntries(COMPARED.map((k) => [k, row[k]]));
}

async function logChange(db: Queryable, candidateId: string, factKey: string, type: string, before: unknown, after: unknown, actor: string) {
  await db.query(
    `INSERT INTO candidate_fact_changes (candidate_id, fact_key, change_type, before, after, actor) VALUES ($1, $2, $3, $4, $5, $6)`,
    [candidateId, factKey, type, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), actor],
  );
}

export interface FactSyncSummary {
  created: number;
  updated: number;
  removed: number;
  keptHumanEdits: number;
  profileVersion: number;
}

export async function syncCandidateFacts(client: DbClient, candidateId: string, derived: CandidateFact[], actor: string): Promise<FactSyncSummary> {
  const existing = new Map(
    (await client.query<FactRow>(`SELECT * FROM candidate_facts WHERE candidate_id = $1`, [candidateId])).rows.map((r) => [r.fact_key, r]),
  );
  const summary = { created: 0, updated: 0, removed: 0, keptHumanEdits: 0 };
  const seen = new Set<string>();
  for (const fact of derived) {
    seen.add(fact.factKey);
    const row = existing.get(fact.factKey);
    const next = asRecord(fact);
    if (!row) {
      await client.query(
        `INSERT INTO candidate_facts (candidate_id, fact_key, category, subject, statement, status, evidence_labels, source,
                                      resume_safe, prohibited, period_text, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [candidateId, fact.factKey, fact.category, fact.subject, fact.statement, fact.status, fact.evidenceLabels, fact.source,
         fact.resumeSafe, fact.prohibited, fact.periodText, fact.sortOrder],
      );
      await logChange(client, candidateId, fact.factKey, "imported", null, next, actor);
      summary.created += 1;
      continue;
    }
    if (row.human_edited) {
      summary.keptHumanEdits += 1;
      continue;
    }
    const before = snapshot(row);
    if (JSON.stringify(before) === JSON.stringify(next)) {
      if (row.sort_order !== fact.sortOrder) await client.query(`UPDATE candidate_facts SET sort_order = $2 WHERE id = $1`, [row.id, fact.sortOrder]);
      continue;
    }
    await client.query(
      `UPDATE candidate_facts SET category = $2, subject = $3, statement = $4, status = $5, evidence_labels = $6, resume_safe = $7,
              prohibited = $8, period_text = $9, sort_order = $10, source = $11
        WHERE id = $1`,
      [row.id, fact.category, fact.subject, fact.statement, fact.status, fact.evidenceLabels, fact.resumeSafe, fact.prohibited,
       fact.periodText, fact.sortOrder, fact.source],
    );
    await logChange(client, candidateId, fact.factKey, "imported", before, next, actor);
    summary.updated += 1;
  }
  // Facts the documents no longer state disappear, unless Walid wrote or edited them.
  for (const [key, row] of existing) {
    if (seen.has(key) || row.human_edited || row.source === "dashboard") continue;
    await client.query(`DELETE FROM candidate_facts WHERE id = $1`, [row.id]);
    await logChange(client, candidateId, key, "deleted", snapshot(row), null, actor);
    summary.removed += 1;
  }
  const version = await snapshotProfileVersion(client, candidateId, "import");
  return { ...summary, profileVersion: version.version };
}

/** Record a new profile version if the fact set changed; returns the current one. */
export async function snapshotProfileVersion(db: Queryable, candidateId: string, reason: string): Promise<{ id: string; version: number }> {
  const facts = (
    await db.query<{ fact_key: string; statement: string; status: CandidateFact["status"]; prohibited: boolean; resume_safe: boolean }>(
      `SELECT fact_key, statement, status, prohibited, resume_safe FROM candidate_facts WHERE candidate_id = $1`,
      [candidateId],
    )
  ).rows;
  const hash = profileHash(facts.map((f) => ({ factKey: f.fact_key, statement: f.statement, status: f.status, prohibited: f.prohibited, resumeSafe: f.resume_safe })));
  const found = await db.query<{ id: string; version: number }>(
    `SELECT id, version FROM candidate_profile_versions WHERE candidate_id = $1 AND facts_sha256 = $2`,
    [candidateId, hash],
  );
  if (found.rows[0]) {
    // An edit that returns to an earlier state reuses that version's id.
    return found.rows[0];
  }
  const { rows } = await db.query<{ id: string; version: number }>(
    `INSERT INTO candidate_profile_versions (candidate_id, version, facts_sha256, fact_count, reason)
     VALUES ($1, COALESCE((SELECT max(version) FROM candidate_profile_versions WHERE candidate_id = $1), 0) + 1, $2, $3, $4)
     RETURNING id, version`,
    [candidateId, hash, facts.length, reason],
  );
  return rows[0]!;
}

export async function currentProfileVersion(db: Queryable, candidateId: string): Promise<{ id: string; version: number } | null> {
  const { rows } = await db.query<{ id: string; version: number }>(
    `SELECT id, version FROM candidate_profile_versions WHERE candidate_id = $1 ORDER BY version DESC LIMIT 1`,
    [candidateId],
  );
  return rows[0] ?? null;
}

export interface FactEdit {
  statement?: string;
  status?: CandidateFact["status"];
  subject?: string | null;
  periodText?: string | null;
  resumeSafe?: boolean;
  prohibited?: boolean;
  category?: FactCategory;
}

/** A dashboard edit. The fact is marked human-edited so imports leave it alone. */
export async function editFact(db: Queryable, candidateId: string, factKey: string, edit: FactEdit, actor: string): Promise<void> {
  const { rows } = await db.query<FactRow>(`SELECT * FROM candidate_facts WHERE candidate_id = $1 AND fact_key = $2 FOR UPDATE`, [candidateId, factKey]);
  const row = rows[0];
  if (!row) throw Object.assign(new Error("Fact not found."), { status: 404 });
  const before = snapshot(row);
  const after = {
    ...before,
    ...(edit.statement !== undefined && { statement: edit.statement.trim() }),
    ...(edit.status !== undefined && { status: edit.status }),
    ...(edit.subject !== undefined && { subject: edit.subject }),
    ...(edit.periodText !== undefined && { period_text: edit.periodText }),
    ...(edit.resumeSafe !== undefined && { resume_safe: edit.resumeSafe }),
    ...(edit.prohibited !== undefined && { prohibited: edit.prohibited }),
    ...(edit.category !== undefined && { category: edit.category }),
  } as ReturnType<typeof snapshot>;
  if (!String(after.statement ?? "").trim()) throw Object.assign(new Error("A fact needs a statement."), { status: 400 });
  const verifying = edit.status === "confirmed" && row.status !== "confirmed";
  await db.query(
    `UPDATE candidate_facts SET statement = $2, status = $3, subject = $4, period_text = $5, resume_safe = $6, prohibited = $7,
            category = $8, human_edited = true, verified_at = CASE WHEN $9 THEN now() ELSE verified_at END
      WHERE id = $1`,
    [row.id, after.statement, after.status, after.subject, after.period_text, after.resume_safe, after.prohibited, after.category, verifying],
  );
  const type = edit.status && edit.status !== row.status ? (edit.status === "confirmed" ? "verified" : "unverified") : "updated";
  await logChange(db, candidateId, factKey, type, before, after, actor);
  await snapshotProfileVersion(db, candidateId, `dashboard ${type}`);
  // Verifying adds a citable fact and breaks nothing; any other change may.
  if (type !== "verified") await invalidateDocumentsCiting(db, factKey, actor);
}

export async function createFact(
  db: Queryable,
  candidateId: string,
  input: { category: FactCategory; subject: string | null; statement: string; status: CandidateFact["status"]; resumeSafe: boolean; periodText: string | null },
  actor: string,
): Promise<string> {
  const key = `custom.${input.category}.${Date.now().toString(36)}`;
  await db.query(
    `INSERT INTO candidate_facts (candidate_id, fact_key, category, subject, statement, status, source, resume_safe, period_text,
                                  sort_order, human_edited, verified_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'dashboard', $7, $8, 10000, true, CASE WHEN $6 = 'confirmed' THEN now() END)`,
    [candidateId, key, input.category, input.subject, input.statement.trim(), input.status, input.resumeSafe, input.periodText],
  );
  await logChange(db, candidateId, key, "created", null, input, actor);
  await snapshotProfileVersion(db, candidateId, "dashboard created");
  return key;
}

export async function deleteFact(db: Queryable, candidateId: string, factKey: string, actor: string): Promise<void> {
  const { rows } = await db.query<FactRow>(`DELETE FROM candidate_facts WHERE candidate_id = $1 AND fact_key = $2 RETURNING *`, [candidateId, factKey]);
  if (!rows[0]) throw Object.assign(new Error("Fact not found."), { status: 404 });
  await logChange(db, candidateId, factKey, "deleted", snapshot(rows[0]), null, actor);
  await snapshotProfileVersion(db, candidateId, "dashboard deleted");
  await invalidateDocumentsCiting(db, factKey, actor);
}

const NOT_YET_SUBMITTED = ["generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission", "needs_human_action"];

/**
 * A document that cites a fact Walid changed or removed was reviewed against
 * the old fact. Unsubmitted applications using it go back to document
 * generation with a fresh revision; nothing stale is attached or submitted.
 */
export async function invalidateDocumentsCiting(db: Queryable, factKey: string, actor: string): Promise<number> {
  const { rows } = await db.query<{ application_id: string; status: string }>(
    `SELECT DISTINCT d.application_id, a.status FROM document_versions d JOIN applications a ON a.id = d.application_id
      WHERE d.qa_status IN ('pending', 'passed') AND d.structured_content::text LIKE $1 AND a.status = ANY($2::text[])`,
    [`%"${factKey.replace(/[%_\\]/g, (c) => `\\${c}`)}"%`, NOT_YET_SUBMITTED],
  );
  for (const { application_id: id, status } of rows) {
    await db.query(`UPDATE document_versions SET qa_status = 'superseded' WHERE application_id = $1 AND qa_status IN ('pending', 'passed')`, [id]);
    await db.query(
      `UPDATE applications SET document_revisions = document_revisions + 1, form_plan = NULL, browser_result = NULL, browser_prep_approved_at = NULL WHERE id = $1`,
      [id],
    );
    await db.query(
      `UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = 'Documents regenerating: a cited fact changed'
        WHERE application_id = $1 AND status = 'open' AND kind = 'final_submission_approval'`,
      [id],
    );
    await db.query(`UPDATE tasks SET status = 'cancelled', finished_at = now(), last_error = 'Cancelled: a cited fact changed' WHERE application_id = $1 AND status IN ('queued', 'deferred')`, [id]);
    if (status === "generating_documents") continue; // already regenerating; the new revision key restarts it
    const path: ApplicationStatus[] = status === "documents_ready" || status === "qa_pending" ? ["generating_documents"] : status === "needs_human_action" ? ["generating_documents"] : ["needs_human_action", "generating_documents"];
    for (const to of path) {
      await transitionApplication(db, { applicationId: id, to, actor, eventType: "fact_changed", details: { factKey } });
    }
  }
  return rows.length;
}
