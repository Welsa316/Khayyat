import { cpSync, mkdtempSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { runMigrations } from "./migrate.js";
import { createPool, type Db } from "./pool.js";
import { insertRun, insertWorker } from "./testing.js";

// Migration 006 rewrites history: it must reclassify only lost leases and
// resolve only the notices those caused, leaving everything else alone.

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://localhost:5432/recruitment_agency_test";
const ALL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../migrations");
let db: Db;
afterAll(() => db?.end());

describe("migration 006 (reliability)", () => {
  it("reclassifies lost leases as interruptions and resolves only their notices", async () => {
    if (!/_test\b/.test(TEST_URL)) throw new Error("not a test database");
    db = createPool(TEST_URL, { max: 2 });
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    const before = mkdtempSync(path.join(os.tmpdir(), "mig-"));
    for (const f of readdirSync(ALL).filter((f) => f < "006")) cpSync(path.join(ALL, f), path.join(before, f));
    await runMigrations(db, before);

    const worker = await insertWorker(db);
    const run = await insertRun(db);
    const task = async (key: string, lastErrorKind: string | null) =>
      (await db.query<{ id: string }>(
        `INSERT INTO tasks (workflow_run_id, kind, input, idempotency_key, status, attempts, last_error_kind, finished_at)
         VALUES ($1, 'discovery_fetch', '{}', $2, 'failed', 1, $3, now()) RETURNING id`, [run, key, lastErrorKind],
      )).rows[0]!.id;
    const exec = (taskId: string, status: string, message: string | null, executor = "deterministic") =>
      db.query(`INSERT INTO task_executions (task_id, attempt, sequence, worker_id, executor, status, error_message) VALUES ($1, 1, 1, $2, $3, $4, $5)`,
        [taskId, worker, executor, status, message]);
    const notice = (taskId: string, key: string) =>
      db.query(`INSERT INTO human_actions (kind, title, detail, dedupe_key, task_id) VALUES ('task_failed', 't', 'd', $1, $2)`, [key, taskId]);

    const slept = await task("slept", "lease_expired");
    await exec(slept, "failed", "Lease expired: the worker stopped responding mid-task (crash, sleep or restart).");
    await notice(slept, "a");
    const restarted = await task("restarted", "lease_expired");
    await exec(restarted, "failed", "Worker restarted while holding this task.");
    const broken = await task("broken", "failed");
    await exec(broken, "failed", "HTTP 500 from source");
    await notice(broken, "b");
    const model = await task("model", "failed");
    await exec(model, "failed", "CLI exited with code 1", "agent");

    const applied = await runMigrations(db, ALL);
    expect(applied.applied).toEqual(["006_reliability.sql"]);

    const rows = (await db.query(
      `SELECT t.idempotency_key AS k, e.status, e.failure_class, e.error_message IS NOT NULL AS kept FROM task_executions e JOIN tasks t ON t.id = e.task_id ORDER BY 1`,
    )).rows;
    expect(rows).toEqual([
      { k: "broken", status: "failed", failure_class: "task", kept: true },
      { k: "model", status: "failed", failure_class: "model", kept: true },
      { k: "restarted", status: "interrupted", failure_class: "infrastructure", kept: true },
      { k: "slept", status: "interrupted", failure_class: "infrastructure", kept: true },
    ]);
    const notices = (await db.query(`SELECT dedupe_key, status, resolution_note IS NOT NULL AS noted FROM human_actions ORDER BY 1`)).rows;
    expect(notices).toEqual([
      { dedupe_key: "a", status: "resolved", noted: true },
      { dedupe_key: "b", status: "open", noted: false },
    ]);
    // History is kept: the tasks stay failed and the change is audited.
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE status = 'failed'`)).rows[0].n).toBe(4);
    const audits = (await db.query(`SELECT action, details FROM audit_log WHERE action LIKE 'migration.%' ORDER BY action`)).rows;
    expect(audits.map((a) => [a.action, a.details.reclassified ?? a.details.resolved])).toEqual([
      ["migration.reclassify_interruptions", 2],
      ["migration.resolve_interruption_notices", 1],
    ]);
  });
});
