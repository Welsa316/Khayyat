import {
  audit,
  claimTask,
  extendLease,
  failTask,
  getFlags,
  getSettings,
  LeaseLostError,
  recoverWorkerLeases,
  openHumanAction,
  releaseTask,
  type Db,
} from "@ra/database";
import {
  claimRequestSchema,
  completeRequestSchema,
  failRequestSchema,
  heartbeatRequestSchema,
  leaseRequestSchema,
  type ClaimedTask,
} from "@ra/shared";
import express, { Router, type Request, type Response } from "express";
import { requireWorker } from "../auth/worker-auth.js";
import { completeWithOutput, prepareClaimedInput } from "../executors/service.js";
import type { Orchestrator } from "../orchestrator/loop.js";

function taskId(req: Request): string {
  const id = req.params.id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw Object.assign(new Error("Invalid task id"), { status: 400 });
  return id;
}

function sendLeaseLost(res: Response, err: unknown): boolean {
  if (err instanceof LeaseLostError) {
    res.status(409).json({ error: err.message });
    return true;
  }
  return false;
}

export function workerRouter(db: Db, orchestrator: Orchestrator, timezone: string): Router {
  const router = Router();
  router.use(requireWorker(db));
  // Discovery batches carry full job descriptions; parsed only once authenticated.
  router.use(express.json({ limit: "15mb" }));

  router.post("/heartbeat", async (req, res) => {
    const body = heartbeatRequestSchema.parse(req.body);
    await db.query(
      `UPDATE workers SET last_heartbeat_at = now(), hostname = $2, version = $3, claude_cli_version = $4,
              claude_auth_method = $5, active_task_count = $6, max_concurrency = $7, started_at = $8,
              health = COALESCE($9, health), last_sleep_detected_at = COALESCE($10, last_sleep_detected_at)
        WHERE id = $1`,
      [req.worker!.id, body.hostname, body.version, body.claudeCliVersion, body.claudeAuthMethod, body.activeTaskCount, body.maxConcurrency, body.startedAt,
       body.health ? JSON.stringify(body.health) : null, body.health?.sleepDetectedAt ?? null],
    );
    const settings = await getSettings(db);
    res.json({ serverTime: new Date().toISOString(), leaseSeconds: settings.lease_seconds });
  });

  router.post("/claim", async (req, res) => {
    const { kinds } = claimRequestSchema.parse(req.body);
    const settings = await getSettings(db);
    const flags = await getFlags(db);
    const task = await claimTask(db, {
      workerId: req.worker!.id,
      kinds,
      leaseSeconds: settings.lease_seconds,
      globalMaxConcurrency: settings.global_max_concurrency,
      timezone,
      allowFable: flags.allow_fable_unattended,
    });
    if (!task) {
      res.status(204).end();
      return;
    }
    const input = await prepareClaimedInput(db, task, timezone);
    if (input === null) {
      res.status(204).end();
      return;
    }
    const agent = task.agent_key
      ? (
          await db.query<{ agent_key: string; model: string; fallback_model: string | null; effort: string | null; timeout_seconds: number; max_turns: number; tools: string[] }>(
            `SELECT agent_key, model, fallback_model, effort, timeout_seconds, max_turns, tools FROM agent_configs WHERE agent_key = $1`,
            [task.agent_key],
          )
        ).rows[0]
      : undefined;
    const claimed: ClaimedTask = {
      taskId: task.id,
      kind: task.kind,
      attempt: task.attempts,
      leaseToken: task.lease_token,
      leaseExpiresAt: task.lease_expires_at.toISOString(),
      agent: agent
        ? {
            key: agent.agent_key,
            // An escalation task runs on its own model; everything else on the configured one.
            model: task.model ?? agent.model,
            fallbackModel: agent.fallback_model,
            effort: agent.effort,
            timeoutSeconds: agent.timeout_seconds,
            maxTurns: agent.max_turns,
            tools: agent.tools,
            allowFable: flags.allow_fable_unattended,
          }
        : null,
      input,
    };
    res.json(claimed);
  });

  router.post("/tasks/:id/extend", async (req, res) => {
    const { leaseToken } = leaseRequestSchema.parse(req.body);
    const settings = await getSettings(db);
    try {
      const expires = await extendLease(db, taskId(req), leaseToken, settings.lease_seconds);
      res.json({ leaseExpiresAt: expires.toISOString() });
    } catch (err) {
      if (!sendLeaseLost(res, err)) throw err;
    }
  });

  router.post("/tasks/:id/complete", async (req, res) => {
    const body = completeRequestSchema.parse(req.body);
    const id = taskId(req);
    let result: Awaited<ReturnType<typeof completeWithOutput>>;
    try {
      result = await completeWithOutput(db, { taskId: id, leaseToken: body.leaseToken, execution: body.execution, output: body.output });
    } catch (err) {
      if (sendLeaseLost(res, err)) return;
      throw err;
    }
    if (!result) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    orchestrator.nudge(result.workflowRunId);
    if (!result.ok) {
      res.status(422).json({ error: result.error, outcome: result.outcome });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/tasks/:id/fail", async (req, res) => {
    const body = failRequestSchema.parse(req.body);
    const id = taskId(req);
    try {
      const outcome = await failTask(db, { taskId: id, ...body });
      const run = (await db.query<{ workflow_run_id: string }>(`SELECT workflow_run_id FROM tasks WHERE id = $1`, [id])).rows[0];
      if (run) orchestrator.nudge(run.workflow_run_id);
      res.json({ ok: true, outcome });
    } catch (err) {
      if (!sendLeaseLost(res, err)) throw err;
    }
  });

  router.post("/tasks/:id/release", async (req, res) => {
    const { leaseToken } = leaseRequestSchema.parse(req.body);
    try {
      await releaseTask(db, taskId(req), leaseToken);
      res.json({ ok: true });
    } catch (err) {
      if (!sendLeaseLost(res, err)) throw err;
    }
  });

  // The browser lane attaches the QA-passed PDFs; only documents of an
  // application with a leased browser task can be fetched.
  router.get("/documents/:id/pdf", async (req, res) => {
    const id = taskId(req);
    const { rows } = await db.query<{ bytes: Buffer }>(
      `SELECT f.bytes FROM document_files f JOIN document_versions v ON v.id = f.document_version_id
        WHERE f.document_version_id = $1 AND f.format = 'pdf' AND v.qa_status = 'passed'
          AND EXISTS (SELECT 1 FROM tasks t WHERE t.application_id = v.application_id AND t.kind IN ('browser_preparation', 'browser_submission')
                        AND t.status = 'leased' AND t.lease_worker_id = $2)`,
      [id, req.worker!.id],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Document not available to this worker." });
      return;
    }
    res.type("application/pdf").send(rows[0].bytes);
  });

  // Notifications the Mac shows (urgent and high now; the daily briefing too).
  router.get("/notifications", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT id, priority, title, body, link FROM notifications
        WHERE delivered_at IS NULL AND (priority IN ('urgent', 'high') OR kind IN ('briefing', 'weekly_report', 'submission'))
          AND created_at > now() - interval '2 days'
        ORDER BY created_at LIMIT 10`,
    );
    res.json({ items: rows });
  });

  router.post("/notifications/:id/delivered", async (req, res) => {
    await db.query(`UPDATE notifications SET delivered_at = now() WHERE id = $1`, [taskId(req)]);
    res.json({ ok: true });
  });

  router.post("/recover", async (req, res) => {
    const recovered = await recoverWorkerLeases(db, req.worker!.id);
    res.json({ recovered });
  });

  router.post("/log", async (req, res) => {
    // Worker lifecycle events (start, stop, auth check) for the audit trail.
    const event = typeof req.body?.event === "string" ? req.body.event.replace(/[^a-z_]/g, "").slice(0, 60) : "unknown";
    const detail = String(req.body?.detail ?? "").slice(0, 500);
    await audit(db, { actorType: "worker", actorId: req.worker!.id, action: `worker.${event}`, details: { detail } });
    if (event === "claude_auth_missing") {
      await openHumanAction(db, {
        kind: "auth_required",
        title: "Claude CLI on the Mac is not logged in",
        detail: `The worker keeps fetching jobs, but agent work is paused until Claude Code is authenticated on the Mac. Run "claude setup-token" and then "npm run worker:token" (see docs/OPERATIONS.md). ${detail}`,
        priority: "high",
        dedupeKey: "auth_required:worker",
      });
    }
    res.json({ ok: true });
  });

  return router;
}
