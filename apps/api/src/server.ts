import path from "node:path";
import { createPool, runMigrations } from "@ra/database";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { startOrchestrator } from "./orchestrator/loop.js";
import { syncAgentConfigs } from "./orchestrator/sync-agents.js";

const log = (msg: string, err?: unknown) => {
  const line = `${new Date().toISOString()} [api] ${msg}`;
  if (err) console.error(line, err);
  else console.log(line);
};

const config = loadConfig();
const db = createPool(config.DATABASE_URL);

// Migrations run on boot behind an advisory lock, so concurrent replicas are safe.
const migrationsDir = process.env.MIGRATIONS_DIR ?? path.resolve(import.meta.dirname, "../../../migrations");
const migrated = await runMigrations(db, migrationsDir);
if (migrated.applied.length) log(`applied migrations: ${migrated.applied.join(", ")}`);
await syncAgentConfigs(db);

const orchestrator = startOrchestrator(db, config.ORCHESTRATOR_TICK_SECONDS, log, config.APP_TIMEZONE);
const app = createApp(db, config, orchestrator);
const server = app.listen(config.PORT, () => log(`listening on :${config.PORT} (${config.NODE_ENV}, schedules in ${config.APP_TIMEZONE})`));

const shutdown = async (signal: string) => {
  log(`${signal} received, shutting down`);
  server.close();
  await orchestrator.stop();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
