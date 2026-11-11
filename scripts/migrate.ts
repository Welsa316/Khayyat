// Apply SQL migrations. Usage: DATABASE_URL=... npm run migrate
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPool, runMigrations } from "@ra/database";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");
const db = createPool(url, { max: 1 });
try {
  const result = await runMigrations(db, dir);
  console.log(`applied: ${result.applied.join(", ") || "(none)"}; already applied: ${result.alreadyApplied.length}`);
} finally {
  await db.end();
}
