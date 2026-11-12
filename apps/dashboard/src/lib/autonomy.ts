// Shapes of the Phase 3 autonomy endpoints. The API builds these inline in
// apps/api/src/routes/autonomy.ts; there is no shared DTO for them yet.
import type { Tone } from "./pipeline";

export type Stage = "A" | "B" | "C" | "D";
export type PolicyKind = "review_required" | "auto_submit_permitted" | "manual_only";
export type ScopeType = "default" | "adapter" | "employer";

export interface PolicyRow {
  id: string;
  scopeType: ScopeType;
  scopeValue: string;
  policy: PolicyKind;
  note: string | null;
  authorizedBy: string | null;
  authorizedAt: string | null;
}

export interface AuthorizationRow {
  id: number;
  action: string;
  scope: string;
  decision: "granted" | "revoked" | "approved" | "rejected";
  grantedBy: string;
  details: Record<string, unknown> | null;
  applicationId: string | null;
  createdAt: string;
}

export interface AutonomyDto {
  rolloutStage: Stage;
  followUpMode: string;
  criteria: Partial<Record<Stage, { met: boolean; evidence: string }>>;
  policies: PolicyRow[];
  authorizations: AuthorizationRow[];
  email: { connected: boolean; lastSyncedAt: string | null; note: string | null; lastError: string | null; messagesSeen: number } | null;
  levels: { level: number; name: string; allowed: string }[];
}

export interface NotificationRow {
  id: string;
  kind: string;
  priority: "urgent" | "high" | "normal";
  title: string;
  body: string;
  link: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface WeeklyReportRow {
  id: string;
  weekStart: string;
  headline: string;
  contentMd: string;
  metrics: Record<string, number>;
  recommendations: { area: string; recommendation: string; evidence: string; requiresApproval: boolean }[];
  modelUsed: string | null;
  createdAt: string;
}

export interface FollowUpRow {
  id: string;
  applicationId: string;
  category: string;
  dueOn: string;
  status: "planned" | "drafted" | "approved" | "sent" | "skipped" | "cancelled";
  reason: string;
  communicationId: string | null;
  jobTitle: string;
  employer: string;
}

export const STAGES: { key: Stage; name: string; summary: string }[] = [
  { key: "A", name: "Shadow", summary: "Everything is prepared, nothing is submitted. You submit by hand." },
  { key: "B", name: "Supervised", summary: "The agency submits only after you approve each application." },
  { key: "C", name: "Allowlisted", summary: "Sources and employers you permit are submitted without asking; the rest still need your approval." },
  { key: "D", name: "Routine", summary: "Same rules as C, run as the normal daily routine." },
];

export const POLICY_LABEL: Record<PolicyKind, string> = {
  review_required: "Needs your approval",
  auto_submit_permitted: "Unattended submission permitted",
  manual_only: "You submit by hand",
};

export const POLICY_TONE: Record<PolicyKind, Tone> = {
  review_required: "neutral",
  auto_submit_permitted: "warn",
  manual_only: "accent",
};

export const SCOPE_LABEL: Record<ScopeType, string> = { default: "Default", adapter: "Source", employer: "Employer" };

export const DECISION_TONE: Record<string, Tone> = { granted: "warn", approved: "ok", revoked: "neutral", rejected: "danger" };

/** Hours until an ISO time; negative when past. */
export function hoursUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  return (new Date(iso).getTime() - Date.now()) / 3_600_000;
}

/** Display order of the command-center groups (ACTION_GROUPS in @ra/shared, which the API applies). */
export const ACTION_GROUP_ORDER = [
  "Submission approval",
  "Security concerns",
  "Authentication",
  "CAPTCHA",
  "Interview scheduling",
  "Missing information",
  "Recruiter response",
  "Failed automation",
  "Other",
] as const;

/** Rebuilds the interview brief from its structured content (same sections the API writes to content_md). */
export function interviewPrepMarkdown(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const bullets = (items: string[]) => items.map((x) => `- ${x}`).join("\n");
  const parts: string[] = [];
  if (typeof o.companyOverview === "string") parts.push(`## Company\n${o.companyOverview}`);
  const req = list<string>(o.roleRequirements);
  if (req.length) parts.push(`## What they will probe\n${bullets(req)}`);
  const exp = list<{ point: string }>(o.relevantExperience);
  if (exp.length) parts.push(`## Your relevant experience\n${bullets(exp.map((e) => e.point))}`);
  const topics = list<{ topic: string; why: string }>(o.likelyTopics);
  if (topics.length) parts.push(`## Likely topics\n${bullets(topics.map((t) => `**${t.topic}**: ${t.why}`))}`);
  const stories = list<{ project: string; story: string }>(o.projectExamples);
  if (stories.length) parts.push(`## Stories to tell\n${stories.map((p) => `### ${p.project}\n${p.story}`).join("\n\n")}`);
  const ask = list<string>(o.questionsToAsk);
  if (ask.length) parts.push(`## Questions to ask\n${bullets(ask)}`);
  const logistics = list<string>(o.logistics);
  parts.push(`## Logistics\n${logistics.length ? bullets(logistics) : "- See the invitation."}`);
  return parts.length > 1 ? parts.join("\n\n") : null;
}
