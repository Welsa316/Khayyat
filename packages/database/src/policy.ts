import { sensitiveTopic, type FormPlan } from "@ra/shared";
import { getFlags } from "./settings.js";
import type { Queryable } from "./pool.js";

// The autonomy policy engine. Every external action is evaluated here before
// it happens; agents have no path that changes the inputs (policies, rollout
// stage, approvals are written only by Walid's authenticated routes, and every
// change is appended to the authorization log).
//
// Levels: 0 observe · 1 internal automation · 2 external preparation ·
// 3 pre-authorized external action · 4 human decision.

export type ExternalAction = "browser_prepare" | "browser_submit" | "send_follow_up";
export type PolicyDecision = { decision: "allow" | "require_approval" | "deny"; level: 0 | 1 | 2 | 3 | 4; reason: string };
export type SubmissionPolicy = "review_required" | "auto_submit_permitted" | "manual_only";

interface AppContext {
  id: string;
  status: string;
  is_test: boolean;
  form_plan: FormPlan | null;
  submission_approved_at: Date | null;
  browser_prep_approved_at: Date | null;
  do_not_contact: boolean;
  employer: string;
  adapter: string | null;
  job_active: boolean;
}

async function context(db: Queryable, applicationId: string): Promise<AppContext> {
  const { rows } = await db.query<AppContext>(
    `SELECT a.id, a.status, a.is_test, a.form_plan, a.submission_approved_at, a.browser_prep_approved_at, a.do_not_contact,
            e.normalized_name AS employer, j.is_active AS job_active,
            (SELECT s.adapter FROM job_postings p JOIN discovery_sources s ON s.id = p.source_id WHERE p.job_id = a.job_id
              ORDER BY p.is_active DESC, p.last_seen_at DESC LIMIT 1) AS adapter
       FROM applications a JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = a.employer_id WHERE a.id = $1`,
    [applicationId],
  );
  if (!rows[0]) throw new Error(`Application ${applicationId} not found.`);
  return rows[0];
}

/** The most specific policy wins: employer, then source adapter, then the default. */
export async function submissionPolicyFor(db: Queryable, employer: string, adapter: string | null): Promise<{ policy: SubmissionPolicy; scope: string }> {
  const { rows } = await db.query<{ scope_type: string; scope_value: string; policy: SubmissionPolicy }>(
    `SELECT scope_type, scope_value, policy FROM submission_policies
      WHERE (scope_type = 'employer' AND scope_value = $1) OR (scope_type = 'adapter' AND scope_value = $2) OR scope_type = 'default'
      ORDER BY CASE scope_type WHEN 'employer' THEN 0 WHEN 'adapter' THEN 1 ELSE 2 END LIMIT 1`,
    [employer, adapter ?? ""],
  );
  const row = rows[0];
  return row ? { policy: row.policy, scope: `${row.scope_type}:${row.scope_value || "*"}` } : { policy: "review_required", scope: "built-in default" };
}

/** Why a plan cannot be submitted unattended, if anything. */
export function planBlockers(plan: FormPlan | null): string[] {
  if (!plan) return ["The form has not been inspected."];
  if (!plan.inspected) return ["The form could not be inspected automatically."];
  const issues: string[] = [];
  for (const f of plan.fields) {
    if (f.required && !f.value) issues.push(`Required field "${f.label}" has no answer.`);
    if (f.status === "drafted") issues.push(`"${f.label}" has a drafted answer that nobody approved.`);
    if (f.value && f.answerSource !== "human" && f.type !== "file" && sensitiveTopic(f.label)) issues.push(`"${f.label}" is sensitive.`);
  }
  return issues;
}

export async function evaluateAction(db: Queryable, action: ExternalAction, applicationId: string): Promise<PolicyDecision> {
  const app = await context(db, applicationId);
  const flags = await getFlags(db);

  if (action === "browser_prepare") {
    if (app.is_test) return { decision: "allow", level: 2, reason: "Test fixture against the local mock employer." };
    if (app.browser_prep_approved_at || !flags.browser_prep_requires_approval) return { decision: "allow", level: 2, reason: "Preparation approved; it stops before Submit." };
    return { decision: "require_approval", level: 2, reason: "Browser preparation on a real employer site needs approval per application." };
  }

  if (action === "send_follow_up") {
    if (app.do_not_contact) return { decision: "deny", level: 4, reason: "The employer asked not to be contacted, or the application is closed." };
    return { decision: "deny", level: 4, reason: "No email provider is connected for sending; follow-ups are drafts for Walid to send." };
  }

  // browser_submit
  if (!app.job_active) return { decision: "deny", level: 4, reason: "The posting is no longer active." };
  if (app.status !== "ready_for_submission") return { decision: "deny", level: 4, reason: `The application is ${app.status.replace(/_/g, " ")}, not ready for submission.` };
  if (app.is_test) return { decision: "allow", level: 3, reason: "Test fixture: submitting to the local mock employer is always allowed." };
  const { policy, scope } = await submissionPolicyFor(db, app.employer, app.adapter);
  if (policy === "manual_only") return { decision: "deny", level: 4, reason: `Submission on this source is manual only (${scope}).` };
  if (flags.rollout_stage === "A") return { decision: "deny", level: 4, reason: "Rollout stage A (shadow): no real submissions." };
  const blockers = planBlockers(app.form_plan);
  if (blockers.length) return { decision: "deny", level: 4, reason: blockers.join(" ") };
  if (app.submission_approved_at) return { decision: "allow", level: 3, reason: "Walid approved this submission." };
  if (policy === "auto_submit_permitted" && (flags.rollout_stage === "C" || flags.rollout_stage === "D")) {
    return { decision: "allow", level: 3, reason: `Pre-authorized: ${scope} permits unattended submission at rollout stage ${flags.rollout_stage}.` };
  }
  return { decision: "require_approval", level: 3, reason: `Submission needs Walid's approval (${scope}, rollout stage ${flags.rollout_stage}).` };
}

export async function recordAuthorization(
  db: Queryable,
  entry: { action: string; scope: string; decision: "granted" | "revoked" | "approved" | "rejected"; grantedBy: string; details?: Record<string, unknown>; applicationId?: string | null },
): Promise<void> {
  await db.query(
    `INSERT INTO authorizations (action, scope, decision, granted_by, details, application_id) VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.action, entry.scope, entry.decision, entry.grantedBy, entry.details ? JSON.stringify(entry.details) : null, entry.applicationId ?? null],
  );
}
