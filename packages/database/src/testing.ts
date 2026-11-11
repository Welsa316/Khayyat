import path from "node:path";
import { fileURLToPath } from "node:url";
import { runMigrations } from "./migrate.js";
import { createPool, type Db } from "./pool.js";

// Test helper: a freshly migrated, disposable database. Only ever pointed at
// TEST_DATABASE_URL (default: local recruitment_agency_test).
const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://localhost:5432/recruitment_agency_test";

export async function freshTestDb(): Promise<Db> {
  if (!/_test\b/.test(TEST_URL)) throw new Error(`Refusing to reset a database whose name does not end in _test: ${TEST_URL}`);
  const db = createPool(TEST_URL, { max: 6 });
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await runMigrations(db, path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../migrations"));
  return db;
}

export async function insertWorker(db: Db, name = "test-worker"): Promise<string> {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO workers (name, token_hash) VALUES ($1, $2) RETURNING id`, [name, `hash-${name}`]);
  return rows[0]!.id;
}

export async function insertAgentConfig(db: Db, key: string, model = "sonnet", overrides: { maxConcurrency?: number; dailyRunLimit?: number; enabled?: boolean } = {}) {
  await db.query(
    `INSERT INTO agent_configs (agent_key, group_key, display_name, description, phase, model, enabled, max_concurrency, daily_run_limit, definition_hash)
     VALUES ($1, 'test', $1, 'test agent', 1, $2, $3, $4, $5, 'x')`,
    [key, model, overrides.enabled ?? true, overrides.maxConcurrency ?? 1, overrides.dailyRunLimit ?? 20],
  );
}

export async function insertRun(db: Db, key = crypto.randomUUID()): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO workflow_runs (workflow_kind, trigger, idempotency_key, max_tasks) VALUES ('daily_discovery', 'manual', $1, 100) RETURNING id`,
    [key],
  );
  return rows[0]!.id;
}

/** A candidate, employer and job, inserted directly. Returns their ids. */
export async function insertJobFixture(
  db: Db,
  opts: { employer?: string; title?: string; location?: string; candidate?: boolean } = {},
): Promise<{ candidateId: string; employerId: string; jobId: string }> {
  const employer = opts.employer ?? "Acme";
  const title = opts.title ?? "Software Engineer I";
  const location = opts.location ?? "Remote - US";
  let candidateId = (await db.query<{ id: string }>(`SELECT id FROM candidates WHERE is_primary`)).rows[0]?.id;
  if (!candidateId) {
    candidateId = (await db.query<{ id: string }>(`INSERT INTO candidates (full_name, email) VALUES ('Test Candidate', 'test@example.com') RETURNING id`)).rows[0]!.id;
  }
  const employerId = (
    await db.query<{ id: string }>(
      `INSERT INTO employers (name, normalized_name) VALUES ($1, lower($1))
       ON CONFLICT (normalized_name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [employer],
    )
  ).rows[0]!.id;
  const jobId = (
    await db.query<{ id: string }>(
      `INSERT INTO jobs (employer_id, fingerprint, title, normalized_title, location_text, category_key, pipeline_status, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, lower($3), $4, 'software_engineering', 'shortlisted', now(), now()) RETURNING id`,
      [employerId, `${employer}|${title}|${location}|${crypto.randomUUID()}`, title, location],
    )
  ).rows[0]!.id;
  return { candidateId, employerId, jobId };
}

export async function insertApplication(db: Db, jobId: string, candidateId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO applications (candidate_id, job_id, status, routing, qualification_score) VALUES ($1, $2, 'qualified', 'priority', 88) RETURNING id`,
    [candidateId, jobId],
  );
  return rows[0]!.id;
}
