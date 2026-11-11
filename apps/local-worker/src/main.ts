import { loadWorkerConfig } from "./config.js";
import { log, Worker } from "./worker.js";

const config = await loadWorkerConfig().catch((err: Error) => {
  log(`configuration error: ${err.message}`);
  // Exit non-zero: launchd retries with its throttle, so a missing token is
  // retried slowly rather than in a hot loop.
  process.exit(78);
});

const worker = new Worker(config);
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void worker.shutdown(signal).finally(() => process.exit(0));
  });
}
process.on("unhandledRejection", (err) => {
  log("unhandled rejection — exiting so launchd restarts cleanly", err);
  process.exit(1);
});

await worker.start();
