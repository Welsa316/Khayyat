import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().default(3000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  ADMIN_PASSWORD_HASH: z.string().startsWith("scrypt$", "ADMIN_PASSWORD_HASH must come from npm run hash-password"),
  APP_TIMEZONE: z.string().default("America/Chicago"),
  DASHBOARD_DIST: z.string().optional(),
  /** Public https origin of this API (e.g. the Railway URL). Enables the remote MCP endpoint. */
  PUBLIC_URL: z.string().url().optional(),
  ORCHESTRATOR_TICK_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n  ");
    throw new Error(`Invalid configuration:\n  ${problems}`);
  }
  return parsed.data;
}
