import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TaskKind } from "@ra/shared";
import { createTask } from "./queue.js";
import { freshTestDb } from "./testing.js";
import type { Db } from "./index.js";

let db: Db;
beforeAll(async () => {
  db = await freshTestDb();
});
afterAll(() => db?.end());

describe("queue and departments", () => {
  it("never queues work no active department owns", async () => {
    await expect(createTask(db, { workflowRunId: null, kind: "draft_client_update" as TaskKind, agentKey: null, input: {}, idempotencyKey: "x-1" })).rejects.toThrow(/exactly one department/);
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n).toBe(0);
    await createTask(db, { workflowRunId: null, kind: "email_sync", agentKey: null, input: {}, idempotencyKey: "x-2" });
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n).toBe(1);
  });
});
