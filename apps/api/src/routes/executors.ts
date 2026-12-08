import { audit, getFlags, recordAuthorization, withTransaction, type Db } from "@ra/database";
import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { EXTERNAL_TASK_KINDS, isExternalKind } from "../executors/registry.js";
import { denyRequest, issueCodeForRequest, SCOPES } from "../mcp/oauth.js";

// Dashboard side of the executor registry: approving an MCP connection
// (which creates its executor with an explicit task allowlist), listing every
// executor, and revoking one.

const uuid = z.string().uuid();

export function executorsRouter(db: Db, publicUrl: string | undefined): Router {
  const router = Router();

  router.get("/oauth/requests/:id", async (req, res) => {
    const row = (await db.query(
      `SELECT r.id, r.scopes, r.redirect_uri, r.expires_at, r.decided_at, c.client_name, c.client_id, c.worker_id
         FROM oauth_requests r JOIN oauth_clients c ON c.client_id = r.client_id WHERE r.id = $1`, [uuid.parse(req.params.id)],
    )).rows[0];
    if (!row) {
      res.status(404).json({ error: "Unknown connection request." });
      return;
    }
    const existing = row.worker_id
      ? (await db.query(`SELECT provider, allowed_kinds FROM workers WHERE id = $1 AND revoked_at IS NULL`, [row.worker_id])).rows[0] ?? null
      : null;
    res.json({
      id: row.id,
      clientName: row.client_name,
      redirectHost: new URL(row.redirect_uri).host,
      scopes: row.scopes,
      expired: row.decided_at != null || new Date(row.expires_at) < new Date(),
      kinds: EXTERNAL_TASK_KINDS,
      existing: existing ? { provider: existing.provider, allowedKinds: existing.allowed_kinds } : null,
    });
  });

  router.post("/oauth/requests/:id/approve", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const body = z
      .object({
        provider: z.enum(["anthropic", "openai", "other"]),
        allowedKinds: z.array(z.string()).max(20).refine((ks) => ks.every(isExternalKind), "Only reasoning task kinds can be delegated"),
        scopes: z.array(z.enum(SCOPES)).min(1).default([...SCOPES]),
      })
      .parse(req.body);
    if (!publicUrl) {
      res.status(400).json({ error: "PUBLIC_URL is not configured." });
      return;
    }
    const redirectTo = await withTransaction(db, async (client) => {
      const r = (await client.query<{ client_id: string; client_name: string; worker_id: string | null; redirect_uri: string }>(
        `SELECT c.client_id, c.client_name, c.worker_id, r.redirect_uri FROM oauth_requests r JOIN oauth_clients c ON c.client_id = r.client_id
          WHERE r.id = $1 AND r.decided_at IS NULL AND r.expires_at > now() FOR UPDATE OF r`, [id],
      )).rows[0];
      if (!r) throw Object.assign(new Error("This connection request has expired or was already answered."), { status: 410 });
      // Narrow the granted scopes to what Walid approved.
      await client.query(`UPDATE oauth_requests SET scopes = (SELECT array_agg(s) FROM unnest(scopes) s WHERE s = ANY($2::text[])) WHERE id = $1`, [id, body.scopes]);
      let workerId = r.worker_id;
      if (workerId) {
        await client.query(`UPDATE workers SET provider = $2, allowed_kinds = $3, revoked_at = NULL WHERE id = $1`, [workerId, body.provider, body.allowedKinds]);
      } else {
        const name = `${r.client_name} (${new URL(r.redirect_uri).host})`.slice(0, 120);
        workerId = (await client.query<{ id: string }>(
          `INSERT INTO workers (name, token_hash, executor_type, provider, allowed_kinds, max_concurrency)
           VALUES ($1 || ' ' || substr(md5(random()::text), 1, 6), $2, 'mcp_client', $3, $4, 1) RETURNING id`,
          // The worker API never accepts this row (executor_type), so its token hash is just a unique placeholder.
          [name, createHash("sha256").update(randomBytes(32)).digest("hex"), body.provider, body.allowedKinds],
        )).rows[0]!.id;
        await client.query(`UPDATE oauth_clients SET worker_id = $2 WHERE client_id = $1`, [r.client_id, workerId]);
      }
      await recordAuthorization(client, {
        action: "mcp_executor", scope: `executor:${workerId}`, decision: "granted", grantedBy: "walid",
        details: { client: r.client_name, provider: body.provider, allowedKinds: body.allowedKinds, scopes: body.scopes },
      });
      return issueCodeForRequest(client, id, publicUrl);
    });
    res.json({ redirectTo });
  });

  router.post("/oauth/requests/:id/deny", async (req, res) => {
    const redirectTo = await denyRequest(db, uuid.parse(req.params.id));
    await audit(db, { actorType: "user", action: "mcp.connection_denied", entityType: "oauth_request", entityId: req.params.id as string });
    res.json({ redirectTo });
  });

  router.get("/executors", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT w.id, w.name, w.executor_type, w.provider, w.allowed_kinds, w.last_heartbeat_at, w.revoked_at, w.created_at,
              (SELECT count(*)::int FROM task_executions e WHERE e.worker_id = w.id AND e.started_at > now() - interval '7 days') AS runs_7d,
              (SELECT count(*)::int FROM task_executions e WHERE e.worker_id = w.id AND e.status = 'succeeded' AND e.started_at > now() - interval '7 days') AS succeeded_7d
         FROM workers w ORDER BY w.revoked_at NULLS FIRST, w.executor_type, w.created_at`,
    );
    res.json({
      items: rows.map((w) => ({
        id: w.id, name: w.name, executorType: w.executor_type, provider: w.provider, allowedKinds: w.allowed_kinds,
        lastSeenAt: w.last_heartbeat_at?.toISOString() ?? null, revokedAt: w.revoked_at?.toISOString() ?? null,
        runs7d: w.runs_7d, succeeded7d: w.succeeded_7d,
      })),
      kinds: EXTERNAL_TASK_KINDS,
      mcpUrl: publicUrl ? new URL("/mcp", publicUrl).href : null,
      mcpEnabled: (await getFlags(db)).mcp_enabled,
    });
  });

  router.post("/executors/:id/revoke", async (req, res) => {
    const id = uuid.parse(req.params.id);
    const done = await withTransaction(db, async (client) => {
      const w = (await client.query(`UPDATE workers SET revoked_at = now() WHERE id = $1 AND executor_type = 'mcp_client' AND revoked_at IS NULL RETURNING id`, [id])).rows[0];
      if (!w) return false;
      await client.query(`UPDATE oauth_clients SET revoked_at = now() WHERE worker_id = $1`, [id]);
      await client.query(`UPDATE oauth_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND client_id IN (SELECT client_id FROM oauth_clients WHERE worker_id = $1)`, [id]);
      await recordAuthorization(client, { action: "mcp_executor", scope: `executor:${id}`, decision: "revoked", grantedBy: "walid" });
      return true;
    });
    if (!done) {
      res.status(404).json({ error: "No active external executor with that id. The local worker is managed with npm run worker:register." });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
