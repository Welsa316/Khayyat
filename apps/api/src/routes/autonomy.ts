import {
  audit,
  evaluateAction,
  getFlags,
  recordAuthorization,
  transitionApplication,
  withTransaction,
  type Db,
  type DbClient,
} from "@ra/database";
import { Router } from "express";
import { z } from "zod";
import { startSubmission } from "../orchestrator/autonomy.js";
import type { Orchestrator } from "../orchestrator/loop.js";
import { iso } from "./mappers.js";

// Every grant of authority goes through these authenticated routes (Walid's
// session only) and is appended to the authorization log. Agents and the
// worker have no route here: they cannot grant themselves anything.

const STAGES = ["A", "B", "C", "D"] as const;

async function stageCriteria(db: Db): Promise<Record<string, { met: boolean; evidence: string }>> {
  const n = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]?.n ?? 0;
  const morningRuns = await n(`SELECT count(*)::int AS n FROM workflow_runs WHERE workflow_kind = 'daily_discovery' AND trigger = 'schedule' AND status IN ('succeeded', 'partially_failed')`);
  const passed = await n(`SELECT count(*)::int AS n FROM document_qa_reviews r JOIN applications a ON a.id = r.application_id WHERE r.verdict = 'passed' AND NOT a.is_test`);
  const verified = await n(`SELECT count(*)::int AS n FROM applications a WHERE NOT a.is_test AND EXISTS (SELECT 1 FROM submission_evidence e WHERE e.application_id = a.id)`);
  const autoVerified = await n(
    `SELECT count(*)::int AS n FROM application_events ev JOIN applications a ON a.id = ev.application_id
      WHERE NOT a.is_test AND ev.event_type IN ('submitted_verified', 'verified_by_email')
        AND EXISTS (SELECT 1 FROM application_events s WHERE s.application_id = a.id AND s.event_type = 'submission_started' AND s.actor = 'policy')`,
  );
  const openUnverified = await n(`SELECT count(*)::int AS n FROM applications WHERE status = 'submission_unverified' AND NOT is_test`);
  return {
    B: { met: morningRuns >= 1 && passed >= 1, evidence: `${morningRuns} scheduled morning run(s), ${passed} QA-passed package(s) in shadow mode (needs 1 and 1).` },
    C: { met: verified >= 3 && openUnverified === 0, evidence: `${verified} verified supervised submission(s) (needs 3); ${openUnverified} unresolved unverified (needs 0).` },
    D: { met: autoVerified >= 5 && openUnverified === 0, evidence: `${autoVerified} verified pre-authorized submission(s) (needs 5); ${openUnverified} unresolved unverified (needs 0).` },
  };
}

export function autonomyRouter(db: Db, orchestrator: Orchestrator): Router {
  const router = Router();

  router.get("/autonomy", async (_req, res) => {
    const flags = await getFlags(db);
    const [policies, log, email] = await Promise.all([
      db.query(`SELECT * FROM submission_policies ORDER BY CASE scope_type WHEN 'default' THEN 0 WHEN 'adapter' THEN 1 ELSE 2 END, scope_value`),
      db.query(`SELECT * FROM authorizations ORDER BY id DESC LIMIT 100`),
      db.query(`SELECT * FROM email_sync_state WHERE id = 1`),
    ]);
    res.json({
      rolloutStage: flags.rollout_stage,
      followUpMode: flags.follow_up_mode,
      criteria: await stageCriteria(db),
      policies: policies.rows.map((p) => ({ id: p.id, scopeType: p.scope_type, scopeValue: p.scope_value, policy: p.policy, note: p.note, authorizedBy: p.authorized_by, authorizedAt: iso(p.authorized_at) })),
      authorizations: log.rows.map((a) => ({ id: Number(a.id), action: a.action, scope: a.scope, decision: a.decision, grantedBy: a.granted_by, details: a.details, applicationId: a.application_id, createdAt: iso(a.created_at) })),
      email: email.rows[0] ? { connected: email.rows[0].connected, lastSyncedAt: iso(email.rows[0].last_synced_at), note: email.rows[0].last_history_note, lastError: email.rows[0].last_error, messagesSeen: email.rows[0].messages_seen } : null,
      levels: [
        { level: 0, name: "Observation", allowed: "Discovery, research, classification, reporting" },
        { level: 1, name: "Internal automation", allowed: "Scoring, documents, QA, workflow transitions" },
        { level: 2, name: "External preparation", allowed: "Open employer forms and fill verified answers, never Submit (approval per application)" },
        { level: 3, name: "Pre-authorized external actions", allowed: "Submit only under an approved policy at rollout stage C or D, or with your approval at stage B" },
        { level: 4, name: "Your decision", allowed: "Sensitive questions, uncertain eligibility, negotiations, anything outside a policy" },
      ],
    });
  });

  router.post("/autonomy/rollout-stage", async (req, res) => {
    const { stage, confirm } = z.object({ stage: z.enum(STAGES), confirm: z.literal(true) }).parse(req.body);
    const flags = await getFlags(db);
    const advancing = STAGES.indexOf(stage) > STAGES.indexOf(flags.rollout_stage);
    if (advancing) {
      const criteria = await stageCriteria(db);
      for (const s of STAGES.slice(STAGES.indexOf(flags.rollout_stage) + 1, STAGES.indexOf(stage) + 1)) {
        const c = criteria[s];
        if (c && !c.met) {
          res.status(409).json({ error: `Stage ${s} criteria are not met yet: ${c.evidence}` });
          return;
        }
      }
    }
    await withTransaction(db, async (client) => {
      await client.query(`UPDATE system_settings SET value = $1::jsonb WHERE key = 'rollout_stage'`, [JSON.stringify(stage)]);
      await recordAuthorization(client, { action: "rollout_stage", scope: "global", decision: advancing ? "granted" : "revoked", grantedBy: "walid", details: { from: flags.rollout_stage, to: stage } });
    });
    res.json({ ok: true, stage });
  });

  router.put("/autonomy/policies", async (req, res) => {
    const body = z
      .object({
        scopeType: z.enum(["default", "adapter", "employer"]),
        scopeValue: z.string().max(200).default(""),
        policy: z.enum(["review_required", "auto_submit_permitted", "manual_only"]),
        note: z.string().max(500).nullable().default(null),
        // An explicit, one-time confirmation is required to permit unattended submission.
        confirm: z.boolean().default(false),
      })
      .parse(req.body);
    if (body.scopeType === "default" && body.policy === "auto_submit_permitted") {
      res.status(400).json({ error: "Unattended submission can only be permitted for a specific source or employer, never as the default." });
      return;
    }
    if (body.policy === "auto_submit_permitted" && !body.confirm) {
      res.status(400).json({ error: "Permitting unattended submission needs an explicit confirmation." });
      return;
    }
    const value = body.scopeType === "employer" ? body.scopeValue.toLowerCase().trim() : body.scopeValue.trim();
    await withTransaction(db, async (client) => {
      await client.query(
        `INSERT INTO submission_policies (scope_type, scope_value, policy, note, authorized_by, authorized_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (scope_type, scope_value) DO UPDATE SET policy = EXCLUDED.policy, note = EXCLUDED.note,
           authorized_by = EXCLUDED.authorized_by, authorized_at = EXCLUDED.authorized_at`,
        [body.scopeType, value, body.policy, body.note, body.policy === "auto_submit_permitted" ? "walid" : null, body.policy === "auto_submit_permitted" ? new Date() : null],
      );
      await recordAuthorization(client, {
        action: "submission_policy",
        scope: `${body.scopeType}:${value || "*"}`,
        decision: body.policy === "auto_submit_permitted" ? "granted" : "revoked",
        grantedBy: "walid",
        details: { policy: body.policy, note: body.note },
      });
    });
    res.json({ ok: true });
  });

  // ---- Per-application submission decisions
  router.post("/applications/:id/approve-submission", async (req, res) => {
    const appId = z.string().uuid().parse(req.params.id);
    const result = await withTransaction(db, async (client: DbClient) => {
      await client.query(`UPDATE applications SET submission_approved_at = now(), submission_approved_by = 'walid' WHERE id = $1 AND status = 'ready_for_submission'`, [appId]);
      const verdict = await evaluateAction(client, "browser_submit", appId);
      if (verdict.decision !== "allow") {
        // Do not keep an approval the policy would not honour.
        await client.query(`UPDATE applications SET submission_approved_at = NULL, submission_approved_by = NULL WHERE id = $1`, [appId]);
        return { started: false, reason: verdict.reason };
      }
      await recordAuthorization(client, { action: "submit_application", scope: `application:${appId}`, decision: "approved", grantedBy: "walid", applicationId: appId });
      return startSubmission(client, appId, "walid");
    });
    if (!result.started) {
      res.status(409).json({ error: result.reason });
      return;
    }
    orchestrator.nudge(null);
    res.json({ ok: true, reason: result.reason });
  });

  router.post("/applications/:id/reject-submission", async (req, res) => {
    const appId = z.string().uuid().parse(req.params.id);
    const { note } = z.object({ note: z.string().max(500).default("") }).parse(req.body ?? {});
    await withTransaction(db, async (client) => {
      await recordAuthorization(client, { action: "submit_application", scope: `application:${appId}`, decision: "rejected", grantedBy: "walid", applicationId: appId, details: { note } });
      await client.query(`UPDATE applications SET submission_approved_at = NULL, submission_approved_by = NULL WHERE id = $1`, [appId]);
      await client.query(
        `UPDATE human_actions SET status = 'dismissed', resolved_at = now(), resolution_note = $2
          WHERE application_id = $1 AND kind = 'final_submission_approval' AND status = 'open'`,
        [appId, note ? `Submission rejected: ${note}` : "Submission rejected"],
      );
    });
    res.json({ ok: true });
  });

  /** Reconciling an uncertain submission: Walid confirms nothing was received. */
  router.post("/applications/:id/not-submitted", async (req, res) => {
    const appId = z.string().uuid().parse(req.params.id);
    const { note } = z.object({ note: z.string().min(3).max(500) }).parse(req.body);
    await withTransaction(db, async (client) => {
      await transitionApplication(client, { applicationId: appId, to: "ready_for_submission", actor: "walid", eventType: "confirmed_not_received", details: { note }, expectedFrom: ["submission_unverified"] });
      await client.query(`UPDATE applications SET submitted_at = NULL, submitted_via = NULL, submission_key = NULL, submission_approved_at = NULL WHERE id = $1`, [appId]);
      await client.query(`UPDATE human_actions SET status = 'resolved', resolved_at = now(), resolution_note = $2 WHERE application_id = $1 AND kind = 'submission_verification' AND status = 'open'`, [appId, `Not received: ${note}`]);
    });
    res.json({ ok: true });
  });

  // ---- Command center helpers
  router.post("/human-actions/:id/defer", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { hours } = z.object({ hours: z.number().int().min(1).max(24 * 14) }).parse(req.body);
    const { rowCount } = await db.query(`UPDATE human_actions SET deferred_until = now() + make_interval(hours => $2) WHERE id = $1 AND status = 'open'`, [id, hours]);
    if (!rowCount) {
      res.status(409).json({ error: "This action is no longer open." });
      return;
    }
    await audit(db, { actorType: "user", action: "human_action.deferred", entityType: "human_action", entityId: id, details: { hours } });
    res.json({ ok: true });
  });

  router.get("/notifications", async (_req, res) => {
    const { rows } = await db.query(`SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100`);
    res.json({ items: rows.map((n) => ({ id: n.id, kind: n.kind, priority: n.priority, title: n.title, body: n.body, link: n.link, deliveredAt: iso(n.delivered_at), createdAt: iso(n.created_at) })) });
  });

  router.get("/weekly-reports", async (_req, res) => {
    const { rows } = await db.query(`SELECT * FROM weekly_reports ORDER BY week_start DESC LIMIT 12`);
    res.json({ items: rows.map((w) => ({ id: w.id, weekStart: String(w.week_start instanceof Date ? w.week_start.toISOString().slice(0, 10) : w.week_start), headline: w.headline, contentMd: w.content_md, metrics: w.metrics, recommendations: w.recommendations, modelUsed: w.model_used, createdAt: iso(w.created_at) })) });
  });

  router.get("/follow-ups", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT f.*, j.title, e.name AS employer FROM follow_ups f JOIN applications a ON a.id = f.application_id JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = a.employer_id ORDER BY f.created_at DESC LIMIT 100`,
    );
    res.json({ items: rows.map((f) => ({ id: f.id, applicationId: f.application_id, category: f.category, dueOn: String(f.due_on instanceof Date ? f.due_on.toISOString().slice(0, 10) : f.due_on), status: f.status, reason: f.reason, communicationId: f.communication_id, jobTitle: f.title, employer: f.employer })) });
  });

  return router;
}
