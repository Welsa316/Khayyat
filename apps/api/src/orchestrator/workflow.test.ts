import { claimTask, completeTask, type Db } from "@ra/database";
import { freshTestDb, insertWorker } from "@ra/database/testing";
import type { CanonicalPosting, ExecutionReport } from "@ra/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { applyTaskResult } from "./apply-results.js";
import { computeRunMetrics } from "./metrics.js";
import { fireDueSchedules } from "./scheduler.js";
import { syncAgentConfigs } from "./sync-agents.js";
import { advanceWorkflow, startWorkflowRun } from "./workflow.js";

let db: Db;
let workerId: string;

const execution: ExecutionReport = {
  executor: "agent", modelRequested: "x", modelsUsed: ["m"], authSource: "none", sessionId: null, startedAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(), durationMs: 1, numTurns: 1, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0,
  cacheCreationTokens: 0, notionalCostUsd: 0, exitCode: 0, resultExcerpt: null,
};

const posting = (id: string, title: string): CanonicalPosting => ({
  adapter: "greenhouse", sourceJobId: id, sourceUrl: `https://x.test/${id}`, applyUrl: null, employerName: "Acme", title,
  department: null, locationText: "Remote - US", city: null, region: null, country: "US", workplaceType: "remote", remoteScope: "us",
  remoteRestrictions: null, employmentType: "full_time", salary: { min: 60000, max: 80000, currency: "USD", period: "year", text: null },
  descriptionText: "Real work.", postedAt: new Date().toISOString(), sourceUpdatedAt: null, contentHash: "b".repeat(64),
});

async function tasksOf(runId: string, kind: string) {
  return (await db.query(`SELECT id, status, agent_key, input FROM tasks WHERE workflow_run_id = $1 AND kind = $2 ORDER BY created_at`, [runId, kind])).rows;
}

/** Claim the given task and complete it through the real result writers. */
async function finish(kind: string, outputFor: (input: { jobIds?: string[] }) => unknown) {
  const claimed = await claimTask(db, { workerId, kinds: [kind as never], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: "America/Chicago" });
  expect(claimed, `expected a claimable ${kind} task`).not.toBeNull();
  const input = claimed!.input as { jobIds?: string[] };
  if (kind === "daily_report") {
    await db.query(`UPDATE tasks SET input = input || '{"reportSnapshot":{"reportDate":"2026-11-11","metrics":{"evaluated":2}}}'::jsonb WHERE id = $1`, [claimed!.id]);
  }
  const output = outputFor(input);
  await completeTask(db, { taskId: claimed!.id, leaseToken: claimed!.lease_token, execution, output, apply: (ctx) => applyTaskResult(ctx, output) });
}

beforeEach(async () => {
  db?.end();
  db = await freshTestDb();
  workerId = await insertWorker(db);
  await syncAgentConfigs(db);
  await db.query(`UPDATE discovery_sources SET enabled = false`);
  await db.query(`UPDATE discovery_sources SET enabled = true WHERE board_token IN ('fleetio', 'veeva')`);
  await db.query(`INSERT INTO candidates (full_name) VALUES ('Test Candidate')`);
});
afterAll(() => db?.end());

describe("daily discovery workflow", () => {
  it("runs discovery → triage → evaluation → report with idempotent fan-out", async () => {
    const started = await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "run-1" });
    expect(started.started).toBe(true);
    const runId = started.workflowRunId!;
    expect(await tasksOf(runId, "discovery_fetch")).toHaveLength(1); // 2 sources, 8 per task

    // A second start while one is running is refused, not duplicated.
    expect((await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "run-2" })).started).toBe(false);

    const sourceId = (await db.query(`SELECT id FROM discovery_sources WHERE board_token = 'fleetio'`)).rows[0].id;
    await finish("discovery_fetch", () => ({
      sources: [{ sourceId, status: "ok", postingCount: 2, relevantCount: 2, error: null, seenSourceJobIds: ["1", "2"] }],
      postings: [
        { sourceId, posting: posting("1", "Software Engineer I"), prescreen: { categoryKey: "software_engineering", score: 80, passed: true, reasons: [] } },
        { sourceId, posting: posting("2", "Associate QA Engineer"), prescreen: { categoryKey: "software_engineering", score: 70, passed: true, reasons: [] } },
      ],
    }));

    await advanceWorkflow(db, runId);
    await advanceWorkflow(db, runId); // repeated ticks must not duplicate tasks
    const triage = await tasksOf(runId, "recruiter_triage");
    expect(triage).toHaveLength(1);
    expect(triage[0].agent_key).toBe("recruiter_software_engineering");

    await finish("recruiter_triage", (input) => ({
      jobs: input.jobIds!.map((jobId, i) => ({
        jobId, decision: i === 0 ? "advance" : "reject", reason: i === 0 ? "in scope" : "needs 5+ years",
        workplaceType: "remote", remoteScope: "us", remoteRestrictions: null, employmentType: "full_time",
        salaryMin: null, salaryMax: null, salaryPeriod: null, requiredQualifications: ["JavaScript"], preferredQualifications: [],
        responsibilities: ["Build features"], knockouts: [], benefitsMentioned: ["Medical"], healthInsuranceMentioned: true,
        interactionLoad: "low", classYearGate: null, yearsExperienceRequired: i === 0 ? null : 5, educationRequired: "Bachelor's in CS",
        certificationsRequired: [], technologies: ["JavaScript", "Vue"], confidence: "high",
      })),
    }));
    await advanceWorkflow(db, runId);
    const evals = await tasksOf(runId, "eligibility_evaluation");
    expect(evals).toHaveLength(1);
    expect(evals[0].input.jobIds).toHaveLength(1); // only the advanced job

    await finish("eligibility_evaluation", (input) => ({
      evaluations: input.jobIds!.map((jobId) => ({
        jobId, verdict: "qualified", tier: "A", fitScore: 78, hardDisqualifiers: [],
        confirmedQualifications: [{ requirement: "JavaScript", evidence: "RewardsDesk (Vue/Express)" }],
        transferableQualifications: [], preferredQualifications: [], gaps: [],
        missingInformation: [{ item: "Benefits eligibility", howToResolve: "Check the benefits page" }],
        interactionLoad: "low", healthBenefits: "confirmed", stability: "good", locationEligibility: "us_remote",
        compensationAssessment: "meets_floor", summary: "Fits.",
        requirementAssessments: [{ requirement: "JavaScript", kind: "mandatory", status: "confirmed", evidence: "RewardsDesk" }],
        employerLegitimacy: "verified", credibility: "Credible early-career candidate.",
      })),
    }));
    expect((await db.query(`SELECT count(*)::int AS n FROM jobs WHERE pipeline_status = 'shortlisted'`)).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM human_actions WHERE kind = 'verify_information'`)).rows[0].n).toBe(1);

    const scored = (await db.query(`SELECT qualification_score, routing, score_breakdown FROM job_evaluations`)).rows[0];
    expect(scored.routing).toBe("priority");
    expect(scored.score_breakdown.components).toHaveLength(5);
    const job = (await db.query(`SELECT technologies, education_required FROM jobs WHERE pipeline_status = 'shortlisted'`)).rows[0];
    expect(job).toEqual({ technologies: ["JavaScript", "Vue"], education_required: "Bachelor's in CS" });

    // Phase 2: the discovery run ends after the audit; qualified jobs flow
    // into the application pipeline and the report moves to the briefing.
    await advanceWorkflow(db, runId);
    expect(await tasksOf(runId, "daily_report")).toHaveLength(0);
    const run = (await db.query(`SELECT status, stage FROM workflow_runs WHERE id = $1`, [runId])).rows[0];
    expect(run).toEqual({ status: "succeeded", stage: "done" });

    const briefing = await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "brief-1", kind: "daily_briefing" });
    expect(await tasksOf(briefing.workflowRunId!, "daily_report")).toHaveLength(1);
    await finish("daily_report", () => ({ headline: "One new priority role.", summaryMarkdown: "## Needs you\nNothing.", priorities: ["Apply"], risks: [] }));
    await advanceWorkflow(db, briefing.workflowRunId!);
    expect((await db.query(`SELECT status FROM workflow_runs WHERE id = $1`, [briefing.workflowRunId])).rows[0].status).toBe("succeeded");
    expect((await db.query(`SELECT metrics FROM daily_reports`)).rows[0].metrics).toEqual({ evaluated: 2 });
  });

  it("guards override a model verdict that breaks the pay floor", async () => {
    const runId = (await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "run-g" })).workflowRunId!;
    const sourceId = (await db.query(`SELECT id FROM discovery_sources WHERE board_token = 'fleetio'`)).rows[0].id;
    const low = { ...posting("9", "Junior Developer"), salary: { min: 15, max: 16, currency: "USD", period: "hour" as const, text: null } };
    await finish("discovery_fetch", () => ({
      sources: [{ sourceId, status: "ok", postingCount: 1, relevantCount: 1, error: null, seenSourceJobIds: ["9"] }],
      postings: [{ sourceId, posting: low, prescreen: { categoryKey: "software_engineering", score: 60, passed: true, reasons: [] } }],
    }));
    const jobId = (await db.query(`SELECT id FROM jobs`)).rows[0].id;
    await db.query(`UPDATE jobs SET pipeline_status = 'awaiting_evaluation' WHERE id = $1`, [jobId]);
    await db.query(`UPDATE workflow_runs SET stage = 'triage' WHERE id = $1`, [runId]);
    await advanceWorkflow(db, runId);
    await finish("eligibility_evaluation", () => ({
      evaluations: [{
        jobId, verdict: "qualified", tier: "S", fitScore: 90, hardDisqualifiers: [], confirmedQualifications: [], transferableQualifications: [],
        preferredQualifications: [], gaps: [], missingInformation: [], interactionLoad: "low", healthBenefits: "unverified",
        stability: "good", locationEligibility: "us_remote", compensationAssessment: "meets_floor", summary: "Model says great.",
        requirementAssessments: [], employerLegitimacy: "verified", credibility: "",
      }],
    }));
    const ev = (await db.query(`SELECT verdict, model_verdict, tier, guard_adjustments FROM job_evaluations`)).rows[0];
    expect(ev).toMatchObject({ verdict: "excluded", model_verdict: "qualified", tier: null });
    expect((await db.query(`SELECT routing FROM job_evaluations`)).rows[0].routing).toBe("rejected");
    expect(ev.guard_adjustments.join()).toMatch(/absolute floor/);
    expect((await db.query(`SELECT pipeline_status FROM jobs WHERE id = $1`, [jobId])).rows[0].pipeline_status).toBe("evaluated");
  });

  it("cancels waiting tasks whose agent was disabled, so the run is not wedged", async () => {
    const runId = (await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "run-w" })).workflowRunId!;
    const sourceId = (await db.query(`SELECT id FROM discovery_sources WHERE board_token = 'fleetio'`)).rows[0].id;
    await finish("discovery_fetch", () => ({
      sources: [{ sourceId, status: "ok", postingCount: 1, relevantCount: 1, error: null, seenSourceJobIds: ["1"] }],
      postings: [{ sourceId, posting: posting("1", "Software Engineer I"), prescreen: { categoryKey: "software_engineering", score: 80, passed: true, reasons: [] } }],
    }));
    await advanceWorkflow(db, runId);
    expect(await tasksOf(runId, "recruiter_triage")).toHaveLength(1);
    await db.query(`UPDATE agent_configs SET enabled = false WHERE agent_key = 'recruiter_software_engineering'`);
    await advanceWorkflow(db, runId);
    expect((await tasksOf(runId, "recruiter_triage"))[0].status).toBe("cancelled");
    expect((await db.query(`SELECT stage FROM workflow_runs WHERE id = $1`, [runId])).rows[0].stage).not.toBe("triage");
  });

  it("reports 'in scope' as jobs that passed the pre-screen, matching the Metrics page", async () => {
    const runId = (await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "run-m" })).workflowRunId!;
    const sourceId = (await db.query(`SELECT id FROM discovery_sources WHERE board_token = 'fleetio'`)).rows[0].id;
    await finish("discovery_fetch", () => ({
      sources: [{ sourceId, status: "ok", postingCount: 3, relevantCount: 3, error: null, seenSourceJobIds: ["1", "2", "3"] }],
      postings: [
        { sourceId, posting: posting("1", "Software Engineer I"), prescreen: { categoryKey: "software_engineering", score: 80, passed: true, reasons: [] } },
        { sourceId, posting: posting("2", "Senior Staff Engineer"), prescreen: { categoryKey: "software_engineering", score: 10, passed: false, reasons: ["seniority"] } },
        { sourceId, posting: posting("3", "Principal Engineer"), prescreen: { categoryKey: "software_engineering", score: 10, passed: false, reasons: ["seniority"] } },
      ],
    }));
    const { metrics } = await computeRunMetrics(db, runId, "America/Chicago");
    expect(metrics).toMatchObject({ new_jobs_found: 3, new_jobs_filtered_out: 2, new_jobs_in_scope: 1 });
  });

  it("fires a due schedule exactly once, however often the tick runs", async () => {
    await db.query(`UPDATE schedules SET last_fired_for = now() - interval '2 days' WHERE key = 'daily-discovery'`);
    expect(await fireDueSchedules(db)).toBe(1);
    expect(await fireDueSchedules(db)).toBe(0);
    expect((await db.query(`SELECT workflow_kind FROM workflow_runs WHERE trigger = 'schedule'`)).rows).toEqual([{ workflow_kind: "daily_discovery" }]);
  });

  it("dispatches each schedule to its own kind of work", async () => {
    await db.query(`UPDATE schedules SET last_fired_for = now() - interval '8 days'`);
    expect(await fireDueSchedules(db)).toBe(6);
    const kinds = (await db.query(`SELECT workflow_kind FROM workflow_runs ORDER BY workflow_kind`)).rows.map((r) => r.workflow_kind);
    expect(kinds).toEqual(["daily_briefing", "daily_discovery", "employer_scouting", "weekly_review"]);
    // The inbox check is a task, not a workflow run.
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE kind = 'email_sync'`)).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'schedule.reconciled'`)).rows[0].n).toBe(1);
    // Scouting fans out one task per enabled recruiter.
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE kind = 'employer_scouting'`)).rows[0].n).toBe(4);
  });

  it("escalates a low-confidence software triage to Opus once, then moves on", async () => {
    const runId = (await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "run-e" })).workflowRunId!;
    const sourceId = (await db.query(`SELECT id FROM discovery_sources WHERE board_token = 'fleetio'`)).rows[0].id;
    await finish("discovery_fetch", () => ({
      sources: [{ sourceId, status: "ok", postingCount: 1, relevantCount: 1, error: null, seenSourceJobIds: ["7"] }],
      postings: [{ sourceId, posting: posting("7", "Software Engineer I"), prescreen: { categoryKey: "software_engineering", score: 80, passed: true, reasons: [] } }],
    }));
    await advanceWorkflow(db, runId);
    const triage = (input: { jobIds?: string[] }, decision: "advance" | "reject", confidence: "low" | "high") => ({
      jobs: input.jobIds!.map((jobId) => ({
        jobId, decision, reason: "close call", workplaceType: "remote", remoteScope: "us", remoteRestrictions: null, employmentType: "full_time",
        salaryMin: null, salaryMax: null, salaryPeriod: null, requiredQualifications: ["2+ years"], preferredQualifications: [], responsibilities: [],
        knockouts: [], benefitsMentioned: [], healthInsuranceMentioned: null, interactionLoad: "low", classYearGate: null,
        yearsExperienceRequired: 2, educationRequired: null, certificationsRequired: [], technologies: [], confidence,
      })),
    });
    await finish("recruiter_triage", (input) => triage(input, "reject", "low"));
    await advanceWorkflow(db, runId);
    const escalation = (await db.query(`SELECT model_override, input FROM tasks WHERE workflow_run_id = $1 AND kind = 'recruiter_triage' AND model_override IS NOT NULL`, [runId])).rows;
    expect(escalation).toHaveLength(1);
    expect(escalation[0].model_override).toBe("opus");
    // The worker is handed the escalation model, not the recruiter's own.
    const claimed = await claimTask(db, { workerId, kinds: ["recruiter_triage"], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: "America/Chicago" });
    expect(claimed!.model).toBe("opus");
    const output = triage(claimed!.input as { jobIds: string[] }, "advance", "high");
    await completeTask(db, { taskId: claimed!.id, leaseToken: claimed!.lease_token, execution, output, apply: (ctx) => applyTaskResult(ctx, output) });
    expect((await db.query(`SELECT pipeline_status FROM jobs`)).rows[0].pipeline_status).toBe("awaiting_evaluation");
    await advanceWorkflow(db, runId);
    expect(await tasksOf(runId, "eligibility_evaluation")).toHaveLength(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM tasks WHERE workflow_run_id = $1 AND model_override IS NOT NULL`, [runId])).rows[0].n).toBe(1);
  });

  it("never hands out a Fable task unless Fable is allowed", async () => {
    await db.query(`UPDATE agent_configs SET model = 'fable' WHERE agent_key = 'chief_of_staff'`);
    await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "brief-f", kind: "daily_briefing" });
    expect(await claimTask(db, { workerId, kinds: ["daily_report"], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: "America/Chicago" })).toBeNull();
    const allowed = await claimTask(db, { workerId, kinds: ["daily_report"], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: "America/Chicago", allowFable: true });
    expect(allowed?.model).toBe("fable");
  });

  it("never hands out a task whose fallback model is Fable", async () => {
    await db.query(`UPDATE agent_configs SET fallback_model = 'claude-fable-5-1' WHERE agent_key = 'chief_of_staff'`);
    await startWorkflowRun(db, { trigger: "manual", idempotencyKey: "brief-fb", kind: "daily_briefing" });
    expect(await claimTask(db, { workerId, kinds: ["daily_report"], leaseSeconds: 60, globalMaxConcurrency: 8, timezone: "America/Chicago" })).toBeNull();
  });
});
