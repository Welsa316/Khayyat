import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import type { Db } from "@ra/database";
import { freshTestDb, insertApplication, insertJobFixture } from "@ra/database/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import type { Config } from "../config.js";

// The authority routes over real HTTP, signed in as Walid: these are the only
// way a stage, policy or approval can change, so they are tested end to end.

const SECRET = "test-session-secret-0123456789abcdef";
let db: Db;
let server: Server;
let base: string;
let appId: string;

function cookie(): string {
  const payload = Buffer.from(JSON.stringify({ sub: "owner", exp: Date.now() + 60_000 })).toString("base64url");
  return `ra_session=${payload}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
}
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, { method, headers: { cookie: cookie(), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const status = async () => (await db.query(`SELECT status FROM applications WHERE id = $1`, [appId])).rows[0].status as string;
const authorizations = async () => (await db.query(`SELECT action, decision FROM authorizations ORDER BY id`)).rows;

beforeEach(async () => {
  server?.close();
  db?.end();
  db = await freshTestDb();
  const config = { NODE_ENV: "test", SESSION_SECRET: SECRET, APP_TIMEZONE: "America/Chicago", ADMIN_PASSWORD_HASH: "x", DASHBOARD_DIST: "/nonexistent" } as unknown as Config;
  server = createApp(db, config, { nudge: () => undefined, stop: async () => undefined }).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const f = await insertJobFixture(db, { employer: "Acme" });
  appId = await insertApplication(db, f.jobId, f.candidateId);
  for (const s of ["researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application", "ready_for_submission"]) {
    await db.query(`UPDATE applications SET status = $2 WHERE id = $1`, [appId, s]);
  }
  await db.query(`UPDATE applications SET form_plan = $2 WHERE id = $1`, [appId, JSON.stringify({ adapter: "greenhouse", applicationUrl: "https://x.test", inspected: true, inspectionNote: "", blockers: [], fields: [] })]);
});
afterAll(() => {
  server?.close();
  db?.end();
});

describe("authority routes", () => {
  it("refuses an approval in shadow mode and keeps no stray approval", async () => {
    const r = await call("POST", `/applications/${appId}/approve-submission`, {});
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/stage A/);
    expect((await db.query(`SELECT submission_approved_at FROM applications WHERE id = $1`, [appId])).rows[0].submission_approved_at).toBeNull();
    expect(await status()).toBe("ready_for_submission");
    expect(await authorizations()).toEqual([]);
  });

  it("starts one logged submission when Walid approves at stage B", async () => {
    await db.query(`UPDATE system_settings SET value = '"B"' WHERE key = 'rollout_stage'`);
    const r = await call("POST", `/applications/${appId}/approve-submission`, {});
    expect(r.status).toBe(200);
    expect(await status()).toBe("submitting");
    expect(await authorizations()).toEqual([{ action: "submit_application", decision: "approved" }]);
    expect((await call("POST", `/applications/${appId}/approve-submission`, {})).status).toBe(409);
  });

  it("will not advance the rollout stage before its criteria are met, but always allows stepping back", async () => {
    const r = await call("POST", "/autonomy/rollout-stage", { stage: "B", confirm: true });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Stage B criteria are not met/);
    expect((await call("POST", "/autonomy/rollout-stage", { stage: "B" })).status).toBe(400); // confirmation required
    await db.query(`UPDATE system_settings SET value = '"C"' WHERE key = 'rollout_stage'`);
    expect((await call("POST", "/autonomy/rollout-stage", { stage: "A", confirm: true })).status).toBe(200);
    expect(await authorizations()).toEqual([{ action: "rollout_stage", decision: "revoked" }]);
  });

  it("cannot change the rollout stage through general settings", async () => {
    const r = await call("PATCH", "/settings", { rollout_stage: "D" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await db.query(`SELECT value FROM system_settings WHERE key = 'rollout_stage'`)).rows[0].value).toBe("A");
  });

  it("permits unattended submission only for a named source, with explicit confirmation", async () => {
    expect((await call("PUT", "/autonomy/policies", { scopeType: "default", policy: "auto_submit_permitted", confirm: true })).status).toBe(400);
    expect((await call("PUT", "/autonomy/policies", { scopeType: "employer", scopeValue: "Acme", policy: "auto_submit_permitted" })).status).toBe(400);
    expect((await call("PUT", "/autonomy/policies", { scopeType: "employer", scopeValue: "Acme", policy: "auto_submit_permitted", confirm: true })).status).toBe(200);
    expect((await db.query(`SELECT scope_value, authorized_by FROM submission_policies WHERE scope_type = 'employer'`)).rows).toEqual([{ scope_value: "acme", authorized_by: "walid" }]);
    expect(await authorizations()).toEqual([{ action: "submission_policy", decision: "granted" }]);
  });

  it("opens a fresh mock-employer test application once the previous one is withdrawn", async () => {
    await db.query(`UPDATE candidates SET is_primary = true`);
    const first = await call("POST", "/test-fixtures/mock-application", {});
    expect(first).toMatchObject({ status: 201 });
    expect((await call("POST", "/test-fixtures/mock-application", {})).body.applicationId).toBe(first.body.applicationId);
    await db.query(`UPDATE applications SET status = 'withdrawn' WHERE id = $1`, [first.body.applicationId]);
    const second = await call("POST", "/test-fixtures/mock-application", {});
    expect(second.body.error ?? "").toBe("");
    expect(second.status).toBe(201);
    expect(second.body.applicationId).not.toBe(first.body.applicationId);
    expect((await db.query(`SELECT is_test FROM applications WHERE id = $1`, [second.body.applicationId])).rows[0].is_test).toBe(true);
  });

  const openAction = (kind: string) =>
    db.query(`INSERT INTO human_actions (kind, title, detail, application_id, dedupe_key) VALUES ($1, 'x', 'x', $2, $3) RETURNING id`, [kind, appId, `${kind}:${appId}`]).then((r) => r.rows[0].id as string);
  const actionStatus = async (id: string) => (await db.query(`SELECT status, deferred_until IS NOT NULL AS deferred FROM human_actions WHERE id = $1`, [id])).rows[0];

  it("defers an open action (not shadowed by the generic resolve route)", async () => {
    const id = await openAction("interview_scheduling");
    expect((await call("POST", `/human-actions/${id}/defer`, { hours: 4 })).status).toBe(200);
    expect(await actionStatus(id)).toEqual({ status: "open", deferred: true });
  });

  it("closes the approval request when Walid rejects a submission", async () => {
    const id = await openAction("final_submission_approval");
    expect((await call("POST", `/applications/${appId}/reject-submission`, { note: "not this one" })).status).toBe(200);
    expect((await actionStatus(id)).status).toBe("dismissed");
  });

  it("closes the reconciliation action once a submission is recorded with evidence", async () => {
    await db.query(`UPDATE applications SET status = 'submitting', submitted_at = now() WHERE id = $1`, [appId]);
    await db.query(`UPDATE applications SET status = 'submission_unverified' WHERE id = $1`, [appId]);
    const id = await openAction("submission_verification");
    const r = await call("POST", `/applications/${appId}/submission`, { evidence: { kind: "confirmation_email", notes: "Email from Acme on Nov 12" } });
    expect(r.status).toBe(200);
    expect(await status()).toBe("submitted");
    expect((await actionStatus(id)).status).toBe("resolved");
  });

  it("refuses every authority route without Walid's session", async () => {
    const res = await fetch(`${base}/api/autonomy/rollout-stage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stage: "D", confirm: true }) });
    expect(res.status).toBe(401);
  });
});
