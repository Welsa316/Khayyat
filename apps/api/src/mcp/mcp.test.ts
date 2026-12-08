import { createHash, createHmac, randomBytes } from "node:crypto";
import http, { type Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { claimTask, type Db } from "@ra/database";
import { freshTestDb, insertJobFixture, insertRun, insertWorker } from "@ra/database/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import type { Config } from "../config.js";
import { syncAgentConfigs } from "../orchestrator/sync-agents.js";

// The remote MCP server end to end over real HTTP: dynamic registration, the
// authorization request, Walid's approval in the dashboard, the PKCE token
// exchange, and then the tools an external agent actually calls.

const SECRET = "test-session-secret-0123456789abcdef";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
let db: Db;
let server: Server;
let base: string;
let jobId: string;

function cookie(): string {
  const payload = Buffer.from(JSON.stringify({ sub: "owner", exp: Date.now() + 60_000 })).toString("base64url");
  return `ra_session=${payload}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
}
async function dashboard(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, { method, headers: { cookie: cookie(), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
async function form(path: string, fields: Record<string, string>) {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Record<string, string> };
}

async function register(redirectUri = REDIRECT) {
  const res = await fetch(`${base}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirectUri], token_endpoint_auth_method: "client_secret_post", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, string> };
}

/** Full consent flow; returns the client and its first token pair. */
async function connect(allowedKinds = ["recruiter_triage"], resource = `${base}/mcp`, tokenResource = resource) {
  const client = (await register()).body;
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    response_type: "code", client_id: client.client_id!, redirect_uri: REDIRECT, code_challenge: challenge,
    code_challenge_method: "S256", state: "st", scope: "agency.read agency.tasks agency.propose", resource,
  });
  const auth = await fetch(`${base}/authorize?${q}`, { redirect: "manual" });
  const location = auth.headers.get("location") ?? "";
  const requestId = /\/connect\/([0-9a-f-]{36})/.exec(location)?.[1];
  if (!requestId) return { client, authStatus: auth.status, location };
  const approved = await dashboard("POST", `/oauth/requests/${requestId}/approve`, { provider: "anthropic", allowedKinds });
  const redirectTo = new URL(approved.body.redirectTo as string);
  expect(redirectTo.origin + redirectTo.pathname).toBe(REDIRECT);
  expect(redirectTo.searchParams.get("state")).toBe("st");
  const token = await form("/token", {
    grant_type: "authorization_code", code: redirectTo.searchParams.get("code")!, code_verifier: verifier, redirect_uri: REDIRECT,
    client_id: client.client_id!, client_secret: client.client_secret!, resource: tokenResource,
  });
  return { client, token: token.body, tokenStatus: token.status, code: redirectTo.searchParams.get("code")!, verifier };
}

async function mcp(accessToken: string) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${accessToken}` } } }));
  return c;
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
const isError = (r: unknown) => (r as { isError?: boolean }).isError === true;

async function seedTriageTask(): Promise<string> {
  const runId = await insertRun(db);
  return (await db.query<{ id: string }>(
    `INSERT INTO tasks (workflow_run_id, kind, agent_key, input, idempotency_key)
     VALUES ($1, 'recruiter_triage', 'recruiter_software_engineering', $2, $3) RETURNING id`,
    [runId, JSON.stringify({ categoryKey: "software_engineering", jobIds: [jobId] }), `triage-${randomBytes(4).toString("hex")}`],
  )).rows[0]!.id;
}
function triageOutput(id: string) {
  return {
    jobs: [{
      jobId: id, decision: "advance", reason: "in scope", workplaceType: "remote", remoteScope: "us", remoteRestrictions: null, employmentType: "full_time",
      salaryMin: null, salaryMax: null, salaryPeriod: null, requiredQualifications: ["JavaScript"], preferredQualifications: [],
      responsibilities: ["Build features"], knockouts: [], benefitsMentioned: ["Medical"], healthInsuranceMentioned: true,
      interactionLoad: "low", classYearGate: null, yearsExperienceRequired: null, educationRequired: "Bachelor's in CS",
      certificationsRequired: [], technologies: ["JavaScript"], confidence: "high",
    }],
  };
}

beforeEach(async () => {
  server?.close();
  db?.end();
  db = await freshTestDb();
  await syncAgentConfigs(db);
  await db.query(`UPDATE system_settings SET value = 'true' WHERE key = 'mcp_enabled'`);
  jobId = (await insertJobFixture(db, { employer: "Acme" })).jobId;
  await db.query(`UPDATE jobs SET description_text = 'Build web features in JavaScript.' WHERE id = $1`, [jobId]);
  // PUBLIC_URL must be known before the app is built, so reserve the port first.
  server = http.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const config = { NODE_ENV: "test", SESSION_SECRET: SECRET, APP_TIMEZONE: "America/Chicago", ADMIN_PASSWORD_HASH: "x", DASHBOARD_DIST: "/nonexistent", PUBLIC_URL: base } as unknown as Config;
  server.on("request", createApp(db, config, { nudge: () => undefined, stop: async () => undefined }));
});
afterAll(() => {
  server?.close();
  db?.end();
});

describe("remote MCP server", () => {
  it("runs a triage task for an approved external agent through the normal validation and applies it", async () => {
    const { token, tokenStatus } = await connect();
    expect(tokenStatus).toBe(200);
    expect(token!.token_type?.toLowerCase()).toBe("bearer");
    const c = await mcp(token!.access_token!);
    const tools = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(["claim_task", "complete_task", "get_agent_activity", "get_application_context", "get_candidate_context", "get_system_status",
      "list_opportunities", "propose_action", "propose_job_source", "renew_task_lease", "report_task_failure"]);

    const taskId = await seedTriageTask();
    const claimed = JSON.parse(text(await c.callTool({ name: "claim_task", arguments: {} })));
    expect(claimed.taskId).toBe(taskId);
    expect(claimed.prompt).toContain("Build web features");
    expect(claimed.outputSchema).toBeTypeOf("object");

    const done = await c.callTool({ name: "complete_task", arguments: { taskId, leaseToken: claimed.leaseToken, output: triageOutput(jobId), model: "claude-opus-5-5" } });
    expect(isError(done)).toBe(false);
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [taskId])).rows[0].status).toBe("succeeded");
    expect((await db.query(`SELECT decision FROM job_triage_decisions WHERE job_id = $1`, [jobId])).rows).toEqual([{ decision: "advance" }]);
    const exec = (await db.query(`SELECT status, executor_type, provider, auth_source FROM task_executions WHERE task_id = $1`, [taskId])).rows;
    expect(exec).toEqual([{ status: "succeeded", executor_type: "mcp_client", provider: "anthropic", auth_source: "external:anthropic" }]);
    await c.close();
  });

  it("rejects invalid output as a validation failure and changes nothing", async () => {
    const { token } = await connect();
    const c = await mcp(token!.access_token!);
    const taskId = await seedTriageTask();
    const claimed = JSON.parse(text(await c.callTool({ name: "claim_task", arguments: {} })));
    const bad = await c.callTool({ name: "complete_task", arguments: { taskId, leaseToken: claimed.leaseToken, output: { jobs: [{ jobId, decision: "maybe" }] } } });
    expect(isError(bad)).toBe(true);
    expect(text(bad)).toMatch(/Rejected/);
    expect((await db.query(`SELECT failure_class FROM task_executions WHERE task_id = $1`, [taskId])).rows).toEqual([{ failure_class: "validation" }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM job_triage_decisions`)).rows[0].n).toBe(0);
    await c.close();
  });

  it("refuses a task kind the executor was not approved for, and another executor's lease", async () => {
    const { token } = await connect(["daily_report"]);
    const c = await mcp(token!.access_token!);
    const taskId = await seedTriageTask();
    expect(JSON.parse(text(await c.callTool({ name: "claim_task", arguments: {} }))).task).toBeNull();
    expect(isError(await c.callTool({ name: "claim_task", arguments: { kinds: ["recruiter_triage"] } }))).toBe(true);
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [taskId])).rows[0].status).toBe("queued");

    // The local worker holds the lease; the external agent cannot complete it.
    const local = await insertWorker(db, "mac");
    const leased = await claimTask(db, { workerId: local, kinds: ["recruiter_triage"], leaseSeconds: 300, globalMaxConcurrency: 8, timezone: "America/Chicago" });
    expect(leased?.id).toBe(taskId);
    const r = await c.callTool({ name: "complete_task", arguments: { taskId, leaseToken: leased!.lease_token, output: triageOutput(jobId) } });
    expect(isError(r)).toBe(true);
    expect(text(r)).toMatch(/do not hold this lease/);
    expect((await db.query(`SELECT status FROM tasks WHERE id = $1`, [taskId])).rows[0].status).toBe("leased");
    expect((await db.query(`SELECT count(*)::int AS n FROM job_triage_decisions`)).rows[0].n).toBe(0);
    // Nor renew it or report it failed.
    expect(isError(await c.callTool({ name: "renew_task_lease", arguments: { taskId, leaseToken: leased!.lease_token } }))).toBe(true);
    expect(isError(await c.callTool({ name: "report_task_failure", arguments: { taskId, leaseToken: leased!.lease_token, reason: "nope" } }))).toBe(true);
    expect((await db.query(`SELECT status, attempts FROM tasks WHERE id = $1`, [taskId])).rows[0]).toEqual({ status: "leased", attempts: 1 });
    await c.close();
  });

  it("stops accepting tokens the moment remote access is turned off or the executor is revoked", async () => {
    const { token } = await connect();
    const probe = () => fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token!.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect((await probe()).status).toBe(200);
    await db.query(`UPDATE system_settings SET value = 'false' WHERE key = 'mcp_enabled'`);
    const off = await probe();
    expect(off.status).toBe(401);
    expect(off.headers.get("www-authenticate")).toMatch(/resource_metadata=/);
    await db.query(`UPDATE system_settings SET value = 'true' WHERE key = 'mcp_enabled'`);
    const workerId = (await db.query(`SELECT id FROM workers WHERE executor_type = 'mcp_client'`)).rows[0].id;
    expect((await dashboard("POST", `/executors/${workerId}/revoke`)).status).toBe(200);
    expect((await probe()).status).toBe(401);
  });

  it("records Walid's decision whenever remote access is switched on or off", async () => {
    expect((await dashboard("PATCH", "/settings", { mcp_enabled: false })).status).toBe(200);
    expect((await dashboard("PATCH", "/settings", { mcp_enabled: true })).status).toBe(200);
    expect((await db.query(`SELECT action, decision FROM authorizations WHERE action = 'mcp_enabled' ORDER BY id`)).rows).toEqual([
      { action: "mcp_enabled", decision: "revoked" }, { action: "mcp_enabled", decision: "granted" },
    ]);
    expect((await dashboard("PATCH", "/settings", { mcp_enabled: "yes" })).status).toBeGreaterThanOrEqual(400);
  });

  it("never presents a remote agent as the Mac worker", async () => {
    const mac = await insertWorker(db, "mac");
    await db.query(`UPDATE workers SET last_heartbeat_at = now() - interval '2 hours' WHERE id = $1`, [mac]);
    const { token } = await connect();
    const c = await mcp(token!.access_token!); // refreshes the connector's last-seen time
    await c.listTools();
    expect(((await dashboard("GET", "/overview")).body.worker as { name: string; online: boolean })).toMatchObject({ name: "mac", online: false });
    expect(((await dashboard("GET", "/system")).body.workers as { name: string }[]).map((w) => w.name)).toEqual(["mac"]);
    const listed = (await dashboard("GET", "/executors")).body as { items: { executorType: string }[]; mcpUrl: string };
    expect(listed.items.map((e) => e.executorType).sort()).toEqual(["claude_code_worker", "mcp_client"]);
    expect(listed.mcpUrl).toBe(`${base}/mcp`);
    await c.close();
  });

  it("refuses an authorization request while remote access is off", async () => {
    await db.query(`UPDATE system_settings SET value = 'false' WHERE key = 'mcp_enabled'`);
    const r = await connect();
    expect(r.token).toBeUndefined();
    expect(r.location).toMatch(/error=access_denied/);
    expect((await db.query(`SELECT count(*)::int AS n FROM oauth_requests`)).rows[0].n).toBe(0);
  });

  it("uses each code once, rotates refresh tokens and revokes the family when a rotated one is replayed", async () => {
    const { client, token, code, verifier } = await connect();
    const again = await form("/token", { grant_type: "authorization_code", code: code!, code_verifier: verifier!, redirect_uri: REDIRECT, client_id: client.client_id!, client_secret: client.client_secret! });
    expect(again.status).toBe(400);

    const refresh = (rt: string) => form("/token", { grant_type: "refresh_token", refresh_token: rt, client_id: client.client_id!, client_secret: client.client_secret! });
    const second = await refresh(token!.refresh_token!);
    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(token!.refresh_token);
    const replay = await refresh(token!.refresh_token!);
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe("invalid_grant");
    // The legitimate holder's newer tokens die with the family.
    expect((await refresh(second.body.refresh_token!)).status).toBe(400);
    const res = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${second.body.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
    expect(res.status).toBe(401);
  });

  it("requires the client secret at the token endpoint", async () => {
    const { client, code, verifier } = await connect();
    const r = await form("/token", { grant_type: "authorization_code", code: code!, code_verifier: verifier!, redirect_uri: REDIRECT, client_id: client.client_id!, client_secret: "wrong" });
    expect(r.status).toBe(401);
  });

  it("will not start an authorization for another server's resource", async () => {
    const r = await connect(["recruiter_triage"], "https://elsewhere.example/mcp");
    expect(r.token).toBeUndefined();
    expect(r.location).toMatch(/error=access_denied/);
    expect((await db.query(`SELECT count(*)::int AS n FROM oauth_requests`)).rows[0].n).toBe(0);
  });

  it("will not exchange a code for a token bound to a different resource", async () => {
    const r = await connect(["recruiter_triage"], `${base}/mcp`, "https://elsewhere.example/mcp");
    expect(r.tokenStatus).toBe(400);
    expect(r.token).toMatchObject({ error: "invalid_grant" });
    expect((await db.query(`SELECT count(*)::int AS n FROM oauth_tokens`)).rows[0].n).toBe(0);
  });

  it("refuses to register a client whose redirect URI is not an approved connector callback", async () => {
    const r = await register("https://attacker.example/callback");
    expect(r.status).toBe(400);
    expect((await db.query(`SELECT count(*)::int AS n FROM oauth_clients`)).rows[0].n).toBe(0);
  });

  it("files proposals for Walid instead of acting, and caps a source proposal to the watchlist", async () => {
    const { token } = await connect();
    const c = await mcp(token!.access_token!);
    const p = await c.callTool({ name: "propose_action", arguments: { title: "Re-audit the Quora role", detail: "Its evaluation predates scoring and never routed." } });
    expect(isError(p)).toBe(false);
    expect((await db.query(`SELECT kind, status FROM human_actions WHERE kind = 'agent_proposal'`)).rows).toEqual([{ kind: "agent_proposal", status: "open" }]);
    const s = await c.callTool({ name: "propose_job_source", arguments: { employerName: "Fleetio Two", careersUrl: "https://boards.greenhouse.io/fleetiotwo", reason: "Hires junior engineers remotely." } });
    expect(isError(s)).toBe(false);
    expect((await db.query(`SELECT status, origin FROM employer_watchlist WHERE normalized_name = 'fleetio two'`)).rows).toEqual([{ status: "proposed", origin: "external_agent" }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM discovery_sources WHERE board_token = 'fleetiotwo'`)).rows[0].n).toBe(0);
    await c.close();
  });
});
