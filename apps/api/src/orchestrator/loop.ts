import { clearExpiredUsageBlocks, recoverExpiredLeases, type Db } from "@ra/database";
import { notify, planFollowUps, startAuthorizedSubmissions } from "./autonomy.js";
import { advancePipeline } from "./pipeline.js";
import { fireDueSchedules } from "./scheduler.js";
import { advanceAllWorkflows, advanceWorkflow, failStalledWorkflows } from "./workflow.js";

export interface Orchestrator {
  /** Advance one run immediately (after a task completes) instead of waiting for the tick. */
  nudge(workflowRunId: string | null): void;
  stop(): Promise<void>;
}

/**
 * The Chief of Staff's heartbeat: recover lost leases, lift expired usage
 * pauses, fire due schedules, advance runs, fail stalled runs. Each step is
 * idempotent, so a crash mid-tick is harmless.
 */
export function startOrchestrator(db: Db, tickSeconds: number, log: (msg: string, err?: unknown) => void, timezone = "America/Chicago"): Orchestrator {
  let running = false;
  let stopped = false;
  let current: Promise<void> = Promise.resolve();

  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const recovered = await recoverExpiredLeases(db);
      if (recovered) log(`recovered ${recovered} task(s) with expired leases`);
      await clearExpiredUsageBlocks(db);
      const fired = await fireDueSchedules(db);
      if (fired) log(`started ${fired} scheduled run(s)`);
      await advanceAllWorkflows(db);
      const pipeline = await advancePipeline(db, timezone);
      if (pipeline.opened || pipeline.advanced) log(`pipeline: opened ${pipeline.opened}, advanced ${pipeline.advanced}`);
      for (const e of pipeline.errors) log(`pipeline: application ${e.applicationId} could not advance: ${e.error}`);
      const submitted = await startAuthorizedSubmissions(db);
      if (submitted) log(`started ${submitted} pre-authorized submission(s)`);
      await planFollowUps(db, timezone);
      await alertOfflineWorker(db);
      const stalled = await failStalledWorkflows(db);
      if (stalled) log(`stopped ${stalled} stalled run(s)`);
    } catch (err) {
      log("orchestrator tick failed", err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    current = tick();
  }, tickSeconds * 1000);
  current = tick();

  return {
    nudge(runId) {
      if (runId) advanceWorkflow(db, runId).catch((err) => log(`advance ${runId} failed`, err));
      // Application steps chain immediately rather than waiting for the next tick.
      advancePipeline(db, timezone).catch((err) => log("pipeline advance failed", err));
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await current;
    },
  };
}

/** One alert per day when the Mac worker has been silent for 30 minutes during working hours. */
async function alertOfflineWorker(db: Db): Promise<void> {
  const { rows } = await db.query<{ last: Date | null; hour: number; day: string }>(
    `SELECT max(last_heartbeat_at) AS last, extract(hour FROM now() AT TIME ZONE 'America/Chicago')::int AS hour,
            to_char(now() AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS day
       FROM workers WHERE revoked_at IS NULL AND executor_type = 'claude_code_worker'`,
  );
  const r = rows[0];
  if (!r?.last || r.hour < 6 || r.hour > 22) return;
  if (Date.now() - new Date(r.last).getTime() < 30 * 60_000) return;
  await notify(db, {
    kind: "system",
    priority: "urgent",
    title: "The Mac worker is offline",
    body: `No heartbeat since ${new Date(r.last).toISOString()}. Agent work is paused until it reconnects.`,
    dedupeKey: `worker_offline:${r.day}`,
  });
}
