import { existsSync } from "node:fs";
import path from "node:path";
import type { Db } from "@ra/database";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { ZodError } from "zod";
import { verifyPassword } from "./auth/password.js";
import { clearSession, hasValidSession, issueSession, loginLimiter, requireUser } from "./auth/session.js";
import type { Config } from "./config.js";
import type { Orchestrator } from "./orchestrator/loop.js";
import { IllegalTransitionError } from "@ra/database";
import { applicationsRouter } from "./routes/applications.js";
import { autonomyRouter } from "./routes/autonomy.js";
import { candidateRouter } from "./routes/candidate.js";
import { jobsRouter } from "./routes/jobs.js";
import { operationsRouter } from "./routes/operations.js";
import { watchlistRouter } from "./routes/watchlist.js";
import { workerRouter } from "./routes/worker.js";
import { executorsRouter } from "./routes/executors.js";
import { mcpRouter } from "./mcp/router.js";

export const VERSION = "0.1.0";

export function createApp(db: Db, config: Config, orchestrator: Orchestrator) {
  const app = express();
  const secure = config.NODE_ENV === "production";
  app.set("trust proxy", 1); // Railway terminates TLS at its proxy
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          fontSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  // Worker API first: it authenticates the bearer token before parsing its
  // (up to 15 MB) bodies, so unauthenticated clients cannot force big parses.
  app.use("/api/worker", workerRouter(db, orchestrator, config.APP_TIMEZONE));
  // Remote MCP endpoint and its OAuth server (own parsers, bearer auth).
  if (config.PUBLIC_URL) app.use(mcpRouter(db, orchestrator, config.APP_TIMEZONE, config.PUBLIC_URL));
  app.use("/api/candidate/import", express.json({ limit: "1mb" }));
  app.use(express.json({ limit: "200kb" }));

  app.get("/api/health", async (_req, res) => {
    try {
      await db.query("SELECT 1");
      res.json({ ok: true, version: VERSION });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // ---- Dashboard session
  const limiter = loginLimiter();
  app.get("/api/auth/me", (req, res) => {
    res.json({ authenticated: hasValidSession(req, config.SESSION_SECRET) });
  });
  app.post("/api/auth/login", async (req, res) => {
    const ip = req.ip ?? "unknown";
    if (limiter.blocked(ip)) {
      res.status(429).json({ error: "Too many failed attempts. Try again in 15 minutes." });
      return;
    }
    // Count the attempt before the (slow) scrypt check, so parallel requests
    // cannot all pass the limiter before any failure is recorded.
    limiter.fail(ip);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!password || !(await verifyPassword(password, config.ADMIN_PASSWORD_HASH))) {
      res.status(401).json({ error: "Incorrect password." });
      return;
    }
    limiter.reset(ip);
    issueSession(res, config.SESSION_SECRET, secure);
    res.json({ ok: true });
  });
  app.post("/api/auth/logout", (_req, res) => {
    clearSession(res, secure);
    res.json({ ok: true });
  });

  // ---- Dashboard API (session cookie)
  const user = requireUser(config.SESSION_SECRET);
  app.use("/api", user, jobsRouter(db));
  // Before operations: its generic /human-actions/:id/:verb would shadow /defer.
  app.use("/api", user, autonomyRouter(db, orchestrator));
  app.use("/api", user, operationsRouter(db, orchestrator, config.APP_TIMEZONE, VERSION));
  app.use("/api", user, candidateRouter(db));
  app.use("/api", user, applicationsRouter(db, orchestrator));
  app.use("/api", user, watchlistRouter(db, orchestrator));
  app.use("/api", user, executorsRouter(db, config.PUBLIC_URL));
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // ---- Built dashboard (same origin, so the session cookie stays first-party)
  const dist = config.DASHBOARD_DIST ?? path.resolve(import.meta.dirname, "../../dashboard/dist");
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: "1h", setHeaders: (res, file) => {
      if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(dist, "index.html"));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: "Invalid request.", issues: err.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) });
      return;
    }
    // The lifecycle refuses illegal moves (in code and in the database): a conflict, not a crash.
    if (err instanceof IllegalTransitionError || ["23514", "23505"].includes((err as { code?: string }).code ?? "")) {
      res.status(409).json({ error: (err as Error).message });
      return;
    }
    const status = (err as { status?: number }).status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: (err as Error).message });
      return;
    }
    console.error("[api] unhandled error", err);
    res.status(500).json({ error: "Internal error. The details are in the server log." });
  });
  return app;
}
