import type { ExecutionReport, TaskKind } from "@ra/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./pool.js";
import { claimTask, completeTask, createTask, failTask, LeaseLostError, recoverExpiredLeases, recoverWorkerLeases, releaseTask } from "./queue.js";
import { freshTestDb, insertAgentConfig, insertRun, insertWorker } from "./testing.js";

let db: Db;
let workerId: string;
let runId: string;

const execution: ExecutionReport = {
  executor: "agent", modelRequested: "sonnet", modelsUsed: ["claude-sonnet-5-5"], authSource: "none", sessionId: "s",
  startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), durationMs: 10, numTurns: 1, inputTokens: 1,
  outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, notionalCostUsd: 0, exitCode: 0, resultExcerpt: null,
};

const claimOpts = (overrides: Partial<Parameters<typeof claimTask>[1]> = {}) => ({
  workerId,
  kinds: ["discovery_fetch", "recruiter_triage", "eligibility_evaluation", "daily_report"] as TaskKind[],
  leaseSeconds: 60,
  globalMaxConcurrency: 4,
  timezone: "America/Chicago",
  ...overrides,
});

async function newTask(kind: "discovery_fetch" | "recruiter_triage", agentKey: string | null, priority = 0, maxAttempts = 3) {
  return (await createTask(db, { workflowRunId: runId, kind, agentKey, input: { n: Math.random() }, idempotencyKey: crypto.randomUUID(), priority, maxAttempts })).id;
}

beforeEach(async () => {
  db?.end();
  db = await freshTestDb();
  workerId = await insertWorker(db);
  runId = await insertRun(db);
  await insertAgentConfig(db, "recruiter", "sonnet", { maxConcurrency: 2 });
});
afterAll(() => db?.end());

describe("task queue", () => {
  it("createTask is idempotent on its key", async () => {
    const a = await createTask(db, { workflowRunId: runId, kind: "discovery_fetch", agentKey: null, input: {}, idempotencyKey: "k1" });
    const b = await createTask(db, { workflowRunId: runId, kind: "discovery_fetch", agentKey: null, input: {}, idempotencyKey: "k1" });
    expect(b.id).toBe(a.id);
    expect(b.created).toBe(false);
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n).toBe(1);
  });

  it("concurrent claims never hand the same task to two workers", async () => {
    for (let i = 0; i < 6; i++) await newTask("discovery_fetch", null);
    const claims = await Promise.all(Array.from({ length: 6 }, () => claimTask(db, claimOpts({ globalMaxConcurrency: 10 }))));
    const ids = claims.map((c) => c?.id).filter(Boolean);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });

  it("enforces the global concurrency cap", async () => {
    await newTask("discovery_fetch", null);
    await newTask("discovery_fetch", null);
    expect(await claimTask(db, claimOpts({ globalMaxConcurrency: 1 }))).not.toBeNull();
    expect(await claimTask(db, claimOpts({ globalMaxConcurrency: 1 }))).toBeNull();
  });

  it("enforces per-agent concurrency and daily run limits", async () => {
    await db.query(`UPDATE agent_configs SET max_concurrency = 1, daily_run_limit = 2`);
    for (let i = 0; i < 3; i++) await newTask("recruiter_triage", "recruiter");
    const first = await claimTask(db, claimOpts());
    expect(first).not.toBeNull();
    expect(await claimTask(db, claimOpts())).toBeNull(); // agent already at concurrency 1
    await completeTask(db, { taskId: first!.id, leaseToken: first!.lease_token, execution, output: {}, apply: async () => undefined });
    const second = await claimTask(db, claimOpts());
    expect(second).not.toBeNull();
    await completeTask(db, { taskId: second!.id, leaseToken: second!.lease_token, execution, output: {}, apply: async () => undefined });
    expect(await claimTask(db, claimOpts())).toBeNull(); // daily limit of 2 reached
  });

  it("usage-limited attempts do not spend the agent's daily budget", async () => {
    await db.query(`UPDATE agent_configs SET daily_run_limit = 1`);
    const id = await newTask("recruiter_triage", "recruiter");
    const first = await claimTask(db, claimOpts());
    await failTask(db, { taskId: id, leaseToken: first!.lease_token, execution, failureKind: "usage_limited", message: "limit", retryAt: null, limitScope: "all" });
    await db.query(`UPDATE usage_blocks SET blocked_until = now() - interval '1 second'`);
    await db.query(`UPDATE tasks SET not_before = now() WHERE id = $1`, [id]);
    expect((await claimTask(db, claimOpts()))?.id).toBe(id);
  });

  it("does not claim a task whose dependency is unfinished", async () => {
    const parent = await newTask("discovery_fetch", null, 0);
    const child = (await createTask(db, { workflowRunId: runId, kind: "discovery_fetch", agentKey: null, input: {}, idempotencyKey: "child", priority: 50, dependsOn: [parent] })).id;
    const claimed = await claimTask(db, claimOpts());
    expect(claimed!.id).toBe(parent); // child has higher priority but is blocked
    await completeTask(db, { taskId: parent, leaseToken: claimed!.lease_token, execution, output: {}, apply: async () => undefined });
    expect((await claimTask(db, claimOpts()))!.id).toBe(child);
  });

  it("rejects completion with a stale lease token and rolls back apply()", async () => {
    await newTask("discovery_fetch", null);
    const claimed = await claimTask(db, claimOpts());
    await expect(
      completeTask(db, { taskId: claimed!.id, leaseToken: crypto.randomUUID(), execution, output: {}, apply: async () => undefined }),
    ).rejects.toBeInstanceOf(LeaseLostError);
    await expect(
      completeTask(db, {
        taskId: claimed!.id, leaseToken: claimed!.lease_token, execution, output: {},
        apply: async (ctx) => {
          await ctx.client.query(`INSERT INTO employers (name, normalized_name) VALUES ('X', 'x')`);
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");
    expect((await db.query(`SELECT count(*)::int AS n FROM employers`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [claimed!.id])).rows[0].status).toBe("leased");
  });

  it("usage limits defer without consuming an attempt and pause only agent work", async () => {
    const agentTask = await newTask("recruiter_triage", "recruiter", 10);
    const claimed = await claimTask(db, claimOpts());
    expect(claimed!.id).toBe(agentTask);
    const resetAt = new Date(Date.now() + 3_600_000).toISOString();
    const outcome = await failTask(db, {
      taskId: agentTask, leaseToken: claimed!.lease_token, execution, failureKind: "usage_limited",
      message: "You've hit your session limit · resets 3:45pm", retryAt: resetAt, limitScope: "all",
    });
    expect(outcome.status).toBe("deferred");
    const row = (await db.query(`SELECT status, attempts, not_before FROM tasks WHERE id = $1`, [agentTask])).rows[0];
    expect(row).toMatchObject({ status: "deferred", attempts: 0 });
    expect(new Date(row.not_before).toISOString()).toBe(resetAt);
    // Even once not_before is cleared, the active usage block keeps agent work paused...
    await db.query(`UPDATE tasks SET not_before = now() WHERE id = $1`, [agentTask]);
    const discovery = await newTask("discovery_fetch", null, 0);
    const next = await claimTask(db, claimOpts());
    expect(next!.id).toBe(discovery); // ...while deterministic discovery still runs.
    expect((await db.query(`SELECT count(*)::int AS n FROM human_actions WHERE kind = 'usage_limit' AND status = 'open'`)).rows[0].n).toBe(1);
  });

  it("retries ordinary failures with backoff, then fails permanently with a human action", async () => {
    const id = await newTask("discovery_fetch", null, 0, 2);
    for (let attempt = 1; attempt <= 2; attempt++) {
      await db.query(`UPDATE tasks SET not_before = now() WHERE id = $1`, [id]);
      const claimed = await claimTask(db, claimOpts());
      const outcome = await failTask(db, { taskId: id, leaseToken: claimed!.lease_token, execution, failureKind: "failed", message: "network down", retryAt: null, limitScope: null });
      expect(outcome.status).toBe(attempt < 2 ? "queued" : "failed");
    }
    expect((await db.query(`SELECT status, attempts FROM tasks WHERE id = $1`, [id])).rows[0]).toMatchObject({ status: "failed", attempts: 2 });
    expect((await db.query(`SELECT count(*)::int AS n FROM task_executions WHERE task_id = $1`, [id])).rows[0].n).toBe(2);
    expect((await db.query(`SELECT count(*)::int AS n FROM human_actions WHERE kind = 'task_failed'`)).rows[0].n).toBe(1);
  });

  it("recovers expired leases (crash/sleep) without spending an attempt, up to a cap", async () => {
    const id = await newTask("discovery_fetch", null, 0, 2);
    await db.query(`UPDATE system_settings SET value = '2' WHERE key = 'max_lease_expiries'`);
    await claimTask(db, claimOpts());
    await db.query(`UPDATE tasks SET lease_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
    expect(await recoverExpiredLeases(db)).toBe(1);
    expect((await db.query(`SELECT status, attempts, lease_expiries FROM tasks WHERE id = $1`, [id])).rows[0]).toMatchObject({ status: "queued", attempts: 0, lease_expiries: 1 });
    expect((await db.query(`SELECT status, failure_class FROM task_executions WHERE task_id = $1 AND attempt = 1`, [id])).rows[0]).toEqual({ status: "interrupted", failure_class: "infrastructure" });
    // Reaching the lease-loss cap fails the task: never an infinite loop.
    await claimTask(db, claimOpts());
    await db.query(`UPDATE tasks SET lease_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await recoverExpiredLeases(db);
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [id])).rows[0].status).toBe("failed");
  });

  it("a restarted worker hands back its leases immediately", async () => {
    const id = await newTask("discovery_fetch", null);
    await claimTask(db, claimOpts());
    expect(await recoverWorkerLeases(db, workerId)).toBe(1);
    expect((await db.query(`SELECT status, lease_token FROM tasks WHERE id = $1`, [id])).rows[0]).toMatchObject({ status: "queued", lease_token: null });
  });

  it("a released task can be claimed and completed again (regression: duplicate execution key)", async () => {
    const id = await newTask("discovery_fetch", null);
    const first = await claimTask(db, claimOpts());
    await releaseTask(db, id, first!.lease_token);
    const second = await claimTask(db, claimOpts());
    expect(second?.id).toBe(id);
    await completeTask(db, { taskId: id, leaseToken: second!.lease_token, execution, output: {}, apply: async () => undefined });
    const rows = (await db.query(`SELECT attempt, status FROM task_executions WHERE task_id = $1 ORDER BY started_at`, [id])).rows;
    expect(rows.map((r) => r.status)).toEqual(["released", "succeeded"]);
  });

  it("a usage-limited task resumes after the pause without a key collision", async () => {
    const id = await newTask("recruiter_triage", "recruiter");
    const first = await claimTask(db, claimOpts());
    await failTask(db, { taskId: id, leaseToken: first!.lease_token, execution, failureKind: "usage_limited", message: "limit", retryAt: null, limitScope: "all" });
    await db.query(`UPDATE usage_blocks SET blocked_until = now() - interval '1 second'`);
    await db.query(`UPDATE tasks SET not_before = now() WHERE id = $1`, [id]);
    const again = await claimTask(db, claimOpts());
    expect(again?.id).toBe(id);
    await completeTask(db, { taskId: id, leaseToken: again!.lease_token, execution, output: {}, apply: async () => undefined });
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [id])).rows[0].status).toBe("succeeded");
  });

  it("a graceful release returns the task without consuming the attempt", async () => {
    const id = await newTask("discovery_fetch", null);
    const claimed = await claimTask(db, claimOpts());
    await releaseTask(db, id, claimed!.lease_token);
    expect((await db.query(`SELECT status, attempts FROM tasks WHERE id = $1`, [id])).rows[0]).toMatchObject({ status: "queued", attempts: 0 });
    expect((await db.query(`SELECT status FROM task_executions WHERE task_id = $1`, [id])).rows[0].status).toBe("released");
  });
});

describe("reliability: interruptions, failure classes and retry bounds", () => {
  const expire = (id: string) => db.query(`UPDATE tasks SET lease_expires_at = now() - interval '1 second', not_before = now() WHERE id = $1`, [id]);
  const ready = (id: string) => db.query(`UPDATE tasks SET not_before = now() WHERE id = $1`, [id]);

  it("a run lost to sleep does not use up the agent's daily run limit (regression)", async () => {
    await db.query(`UPDATE agent_configs SET daily_run_limit = 1`);
    const id = await newTask("recruiter_triage", "recruiter");
    await claimTask(db, claimOpts());
    await expire(id);
    expect(await recoverExpiredLeases(db)).toBe(1);
    await ready(id);
    const again = await claimTask(db, claimOpts());
    expect(again?.id).toBe(id); // before the fix: null, the interrupted run had spent the only run of the day
    await completeTask(db, { taskId: id, leaseToken: again!.lease_token, execution, output: {}, apply: async () => undefined });
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [id])).rows[0].status).toBe("succeeded");
  });

  it("interruptions are not counted as agent failures", async () => {
    const id = await newTask("recruiter_triage", "recruiter");
    await claimTask(db, claimOpts());
    await expire(id);
    await recoverExpiredLeases(db);
    const failures = (await db.query(`SELECT count(*)::int AS n FROM task_executions WHERE status IN ('failed', 'timed_out', 'invalid_output')`)).rows[0].n;
    const interrupted = (await db.query(`SELECT count(*)::int AS n FROM task_executions WHERE status = 'interrupted'`)).rows[0].n;
    expect({ failures, interrupted }).toEqual({ failures: 0, interrupted: 1 });
  });

  it("backs off after repeated interruptions instead of reclaiming at once", async () => {
    const id = await newTask("discovery_fetch", null);
    await claimTask(db, claimOpts());
    await expire(id);
    await recoverExpiredLeases(db); // first loss: retry immediately
    expect(await claimTask(db, claimOpts())).not.toBeNull();
    await expire(id);
    await recoverExpiredLeases(db); // second loss: wait
    expect(await claimTask(db, claimOpts())).toBeNull();
    const wait = (await db.query(`SELECT extract(epoch FROM not_before - now())::int AS s FROM tasks WHERE id = $1`, [id])).rows[0].s;
    expect(wait).toBeGreaterThan(30);
  });

  it("gives up after the interruption cap with one notice per task kind, which a later success resolves", async () => {
    await db.query(`UPDATE system_settings SET value = '2' WHERE key = 'max_lease_expiries'`);
    const ids = [await newTask("discovery_fetch", null), await newTask("discovery_fetch", null)];
    for (let round = 0; round < 2; round++) {
      for (const id of ids) {
        await ready(id);
        const c = await claimTask(db, claimOpts({ globalMaxConcurrency: 10 }));
        expect(c).not.toBeNull();
        await expire(c!.id);
      }
      await recoverExpiredLeases(db);
    }
    expect((await db.query(`SELECT status, last_failure_class FROM tasks WHERE id = ANY($1)`, [ids])).rows).toEqual([
      { status: "failed", last_failure_class: "infrastructure" },
      { status: "failed", last_failure_class: "infrastructure" },
    ]);
    const notices = (await db.query(`SELECT kind, status, dedupe_key FROM human_actions`)).rows;
    expect(notices).toEqual([{ kind: "system_health", status: "open", dedupe_key: "interrupted:discovery_fetch" }]);

    const later = await newTask("discovery_fetch", null);
    const c = await claimTask(db, claimOpts());
    await completeTask(db, { taskId: later, leaseToken: c!.lease_token, execution, output: {}, apply: async () => undefined });
    expect((await db.query(`SELECT status FROM human_actions`)).rows[0].status).toBe("resolved");
  });

  it("usage-limit pauses are refunded but capped, so a task cannot defer forever", async () => {
    await db.query(`UPDATE system_settings SET value = '3' WHERE key = 'max_deferrals'`);
    const id = await newTask("recruiter_triage", "recruiter");
    const outcomes: string[] = [];
    for (let i = 0; i < 3; i++) {
      await db.query(`UPDATE usage_blocks SET cleared_at = now()`);
      await ready(id);
      const c = await claimTask(db, claimOpts());
      expect(c).not.toBeNull();
      outcomes.push((await failTask(db, { taskId: id, leaseToken: c!.lease_token, execution, failureKind: "usage_limited", message: "limit", retryAt: null, limitScope: "all" })).status);
    }
    expect(outcomes).toEqual(["deferred", "deferred", "failed"]);
    expect((await db.query(`SELECT status, attempts, deferrals, last_failure_class FROM tasks WHERE id = $1`, [id])).rows[0]).toEqual({
      status: "failed", attempts: 1, deferrals: 3, last_failure_class: "subscription",
    });
  });

  it("records a failure class for every ended attempt", async () => {
    const cases: Array<[Parameters<typeof failTask>[1]["failureKind"], string, "agent" | "deterministic", string | undefined, string]> = [
      ["invalid_output", "schema mismatch", "agent", undefined, "validation"],
      ["failed", "CLI exited with code 1", "agent", undefined, "model"],
      ["timed_out", "timed out", "agent", undefined, "model"],
      ["failed", "Could not prepare task input: no candidate", "agent", undefined, "task"],
      ["failed", "HTTP 500 from source", "deterministic", undefined, "task"],
      ["failed", "Worker error: boom", "deterministic", "infrastructure", "infrastructure"],
      ["auth_error", "not logged in", "agent", "model", "subscription"], // a pause cannot be relabelled
    ];
    for (const [kind, message, executor, explicit, expected] of cases) {
      const id = await newTask(executor === "agent" ? "recruiter_triage" : "discovery_fetch", executor === "agent" ? "recruiter" : null);
      await db.query(`UPDATE usage_blocks SET cleared_at = now()`);
      const c = await claimTask(db, claimOpts());
      expect(c?.id).toBe(id);
      await failTask(db, {
        taskId: id, leaseToken: c!.lease_token, execution: { ...execution, executor }, failureKind: kind, message, retryAt: null, limitScope: null,
        ...(explicit ? { failureClass: explicit as "model" } : {}),
      });
      const row = (await db.query(`SELECT e.failure_class AS e, t.last_failure_class AS t FROM task_executions e JOIN tasks t ON t.id = e.task_id WHERE e.task_id = $1`, [id])).rows[0];
      expect([kind, message, row]).toEqual([kind, message, { e: expected, t: expected }]);
    }
  });
});
