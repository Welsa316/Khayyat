import { clearExpiredUsageBlocks, recoverExpiredLeases, type Db } from "@ra/database";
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
