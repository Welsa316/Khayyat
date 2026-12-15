import { claimTask, completeTask, type Db } from "@ra/database";
import { freshTestDb, insertJobFixture, insertWorker } from "@ra/database/testing";
import type { ExecutionReport } from "@ra/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { applyTaskResult, validateTaskOutput } from "./apply-results.js";
import { isPlausibleEmployerName, proposeIdleSourcePauses, SOURCE_CAPS } from "./source-discovery.js";
import { syncAgentConfigs } from "./sync-agents.js";
import { startWorkflowRun } from "./workflow.js";

const TZ = "America/Chicago";
let db: Db;
let workerId: string;
afterAll(() => db?.end());

const execution: ExecutionReport = {
  executor: "agent", modelRequested: "claude-sonnet-5-5", modelsUsed: ["claude-sonnet-5-5"], authSource: "none", sessionId: null,
  startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), durationMs: 1, numTurns: 1, inputTokens: 1, outputTokens: 1,
  cacheReadTokens: 0, cacheCreationTokens: 0, notionalCostUsd: 0, exitCode: 0, resultExcerpt: null,
};

const suggestion = (name: string, verified: boolean) => ({
  employerName: name, website: null, careersUrl: verified ? `https://boards.greenhouse.io/${name.toLowerCase().replace(/\W/g, "")}` : null,
  sector: "software" as const, region: null, reason: "fits",
  detection: verified
    ? { adapter: "greenhouse" as const, boardToken: name.toLowerCase().replace(/\W/g, ""), verified: true, postingCount: 5, note: "Public greenhouse board answered." }
    : { adapter: null, boardToken: null, verified: false, postingCount: null, note: "No public job board could be verified." },
});

/** Complete one scouting task through the real validator and writer. */
async function scout(suggestions: ReturnType<typeof suggestion>[]) {
  const task = await claimTask(db, { workerId, kinds: ["employer_scouting"], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: TZ });
  expect(task).not.toBeNull();
  const out = validateTaskOutput("employer_scouting", { suggestions });
  await completeTask(db, { taskId: task!.id, leaseToken: task!.lease_token, execution, output: out, apply: (ctx) => applyTaskResult(ctx, out) });
}

const watch = async () =>
  (await db.query(`SELECT employer_name, status, discovery_source_id IS NOT NULL AS reading, check_note FROM employer_watchlist ORDER BY employer_name`)).rows;
const enabledSources = async () => (await db.query(`SELECT count(*)::int AS n FROM discovery_sources WHERE enabled`)).rows[0].n;

describe("source discovery", () => {
  beforeEach(async () => {
    await db?.end();
    db = await freshTestDb();
    await syncAgentConfigs(db);
    workerId = await insertWorker(db);
    await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "scout-1", kind: "employer_scouting" });
  });

  it("rejects suggestions that carry the model's working-out instead of an employer", () => {
    for (const junk of ["Folgers? no - Zatarain's (McCormick)", "Textron? placeholder", "Pontchartrain... ", "Louisiana Pigment/… placeholder", "Acme TBD"]) {
      expect(isPlausibleEmployerName(junk), junk).toBe(false);
    }
    for (const real of ["Ochsner Health", "Blue Cross and Blue Shield of Louisiana", "Iberiabank (First Horizon)", "Textron Marine & Land Systems", "Louisiana State University (LSU) Health"]) {
      expect(isPlausibleEmployerName(real), real).toBe(true);
    }
  });

  it("switches on verified boards automatically, up to the weekly cap, and leaves the rest as proposals", async () => {
    const before = await enabledSources();
    const verified = Array.from({ length: SOURCE_CAPS.activationsPerWeek + 2 }, (_, i) => suggestion(`Verified Co ${String.fromCharCode(65 + i)}`, true));
    await scout([...verified, suggestion("Unverified Co", false), suggestion("Textron? placeholder", true)]);

    const rows = await watch();
    expect(await enabledSources()).toBe(before + SOURCE_CAPS.activationsPerWeek);
    expect(rows.filter((r) => r.status === "active" && r.reading)).toHaveLength(SOURCE_CAPS.activationsPerWeek);
    const waiting = rows.filter((r) => r.employer_name.startsWith("Verified") && r.status === "proposed");
    expect(waiting).toHaveLength(2);
    expect(waiting.every((r) => !r.reading && /limit is 10/.test(r.check_note))).toBe(true);
    expect(rows.find((r) => r.employer_name === "Unverified Co")).toMatchObject({ status: "unsupported", reading: false });
    expect(rows.some((r) => r.employer_name.includes("placeholder"))).toBe(false);
  });

  it("never switches anything on past the total source cap", async () => {
    await db.query(
      `INSERT INTO discovery_sources (adapter, board_token, display_name) SELECT 'greenhouse', 'filler' || g, 'Filler ' || g FROM generate_series(1, $1) g`,
      [SOURCE_CAPS.maxEnabledSources],
    );
    await scout([suggestion("Late Co", true)]);
    expect((await watch()).find((r) => r.employer_name === "Late Co")).toMatchObject({ status: "proposed", reading: false });
  });

  it("proposes pausing only sources with nothing in scope for 60 days, once, and stays quiet after a dismissal", async () => {
    const source = async (token: string) =>
      (await db.query(`INSERT INTO discovery_sources (adapter, board_token, display_name, last_status, created_at) VALUES ('greenhouse', $1, $1, 'ok', now() - interval '90 days') RETURNING id`, [token])).rows[0].id;
    const idle = await source("idle");
    const useful = await source("useful");
    await source("young").then((id) => db.query(`UPDATE discovery_sources SET created_at = now() WHERE id = $1`, [id]));
    const post = async (sourceId: string, name: string, rejected: boolean) => {
      const f = await insertJobFixture(db, { employer: name, title: `${name} Engineer` });
      if (rejected) await db.query(`UPDATE jobs SET pipeline_status = 'prescreen_rejected' WHERE id = $1`, [f.jobId]);
      await db.query(`INSERT INTO job_postings (job_id, source_id, source_job_id, source_url, content_hash) VALUES ($1, $2, '1', 'https://x.test', 'h')`, [f.jobId, sourceId]);
    };
    await post(idle, "Idle Senior", true);
    await post(useful, "Useful Junior", false);

    expect(await proposeIdleSourcePauses(db)).toBe(1);
    const open = (await db.query(`SELECT title, kind, status FROM human_actions WHERE dedupe_key LIKE 'source-idle:%'`)).rows;
    expect(open).toEqual([{ title: "Pause idle?", kind: "agent_proposal", status: "open" }]);
    // Nothing is paused by the check itself.
    expect((await db.query(`SELECT enabled FROM discovery_sources WHERE id = $1`, [idle])).rows[0].enabled).toBe(true);
    // Running again does not duplicate the open proposal.
    await proposeIdleSourcePauses(db);
    expect((await db.query(`SELECT count(*)::int AS n FROM human_actions WHERE dedupe_key LIKE 'source-idle:%'`)).rows[0].n).toBe(1);
    // Dismissed: not raised again.
    await db.query(`UPDATE human_actions SET status = 'dismissed' WHERE dedupe_key LIKE 'source-idle:%'`);
    expect(await proposeIdleSourcePauses(db)).toBe(0);
  });

  it("runs the idle-source check with the weekly review", async () => {
    await db.query(`INSERT INTO discovery_sources (adapter, board_token, display_name, last_status, created_at) VALUES ('lever', 'quiet', 'Quiet', 'ok', now() - interval '90 days')`);
    await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "weekly-2", kind: "weekly_review" });
    expect((await db.query(`SELECT title FROM human_actions WHERE dedupe_key LIKE 'source-idle:%'`)).rows).toEqual([{ title: "Pause Quiet?" }]);
  });
});
