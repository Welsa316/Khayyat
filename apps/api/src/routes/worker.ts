import {
  audit,
  claimTask,
  completeTask,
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
  type ExecutionReport,
} from "@ra/shared";
import express, { Router, type Request, type Response } from "express";
import { requireWorker } from "../auth/worker-auth.js";
import { applyTaskResult, OutputRejectedError, validateTaskOutput } from "../orchestrator/apply-results.js";
import { hydrateTaskInput } from "../orchestrator/hydrate.js";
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
    let input: unknown;
    try {
      input = await hydrateTaskInput(db, task.kind, task.input, timezone);
      if (task.kind === "weekly_review") {
        await db.query(`UPDATE tasks SET input = input || jsonb_build_object('snapshot', $2::jsonb) WHERE id = $1`, [task.id, JSON.stringify(input)]);
      }
      if (task.kind === "daily_report") {
        const snapshot = input as { reportDate: string; metrics: Record<string, number> };
        await db.query(`UPDATE tasks SET input = input || jsonb_build_object('reportSnapshot', $2::jsonb) WHERE id = $1`, [
          task.id,
          JSON.stringify({ reportDate: snapshot.reportDate, metrics: snapshot.metrics }),
        ]);
      }
    } catch (err) {
      // The task cannot even be prepared (missing candidate profile, deleted
      // jobs): record it as a failed attempt rather than handing out bad input.
      const now = new Date().toISOString();
      const execution: ExecutionReport = {
        executor: task.agent_key ? "agent" : "deterministic", modelRequested: null, modelsUsed: [], authSource: null, sessionId: null,
        startedAt: now, finishedAt: now, durationMs: 0, numTurns: null, inputTokens: null, outputTokens: null,
        cacheReadTokens: null, cacheCreationTokens: null, notionalCostUsd: null, exitCode: null, resultExcerpt: null,
      };
      await failTask(db, {
        taskId: task.id, leaseToken: task.lease_token, execution, failureKind: "failed",
        message: `Could not prepare task input: ${(err as Error).message}`, retryAt: null, limitScope: null,
      });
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
    const kindRow = (await db.query<{ kind: ClaimedTask["kind"]; workflow_run_id: string; agent_key: string | null }>(
      `SELECT kind, workflow_run_id, agent_key FROM tasks WHERE id = $1`,
      [id],
    )).rows[0];
    if (!kindRow) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    try {
      const output = validateTaskOutput(kindRow.kind, body.output);
      await completeTask(db, {
        taskId: id,
        leaseToken: body.leaseToken,
        execution: body.execution,
        output,
        apply: (ctx) => applyTaskResult(ctx, output),
      });
      if (kindRow.agent_key) {
        // A successful agent run proves Claude authentication works again.
        await db.query(
          `UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = 'An agent run succeeded; authentication works.'
            WHERE status = 'open' AND kind = 'auth_required'`,
        );
      }
      res.json({ ok: true });
    } catch (err) {
      if (sendLeaseLost(res, err)) return;
      if (err instanceof OutputRejectedError) {
        const outcome = await failTask(db, {
          taskId: id, leaseToken: body.leaseToken, execution: body.execution, failureKind: "invalid_output",
          message: err.message, retryAt: null, limitScope: null,
        });
        res.status(422).json({ error: err.message, outcome });
        return;
      }
      throw err;
    } finally {
      orchestrator.nudge(kindRow.workflow_run_id);
    }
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
