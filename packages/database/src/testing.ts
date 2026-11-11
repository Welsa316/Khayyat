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
