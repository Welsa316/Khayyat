import { TASK_KINDS, type TaskKind } from "./constants.js";

// Departments: the unit the agency grows by. A department is a set of task
// kinds, the external actions it may *request*, and the things it may never
// do. All of them share one PostgreSQL database, one queue and orchestrator,
// one local worker and executor registry, one approval queue and one
// authorization log. None brings its own scheduler, credentials or paid API.
//
// This list is code, not data: no agent, setting or dashboard action can grant
// a department more authority. Only recruitment is active. The others are
// declared so the boundaries exist before any work does; a planned
// department owns no task kinds and may request nothing, so nothing of it can
// be queued.

export const DEPARTMENT_KEYS = [
  "recruitment",
  "communications",
  "project_intelligence",
  "engineering",
  "business_development",
  "client_operations",
] as const;
export type DepartmentKey = (typeof DEPARTMENT_KEYS)[number];

/** How an external action is allowed to happen. Nothing is ever unconditional. */
export type ActionGate =
  /** Read-only access to public or already-authorized data, within fixed caps. */
  | "read_only_within_caps"
  /** Produces a draft Walid reviews; the department can never send or publish it. */
  | "draft_only"
  /** Each occurrence needs Walid's approval, or a narrower standing policy he authorized once in the log. */
  | "per_action_approval";

export interface DepartmentAction {
  key: string;
  description: string;
  gate: ActionGate;
}

export interface Department {
  key: DepartmentKey;
  label: string;
  status: "active" | "planned";
  purpose: string;
  taskKinds: readonly TaskKind[];
  externalActions: readonly DepartmentAction[];
  /** Plausible first tasks, for planning only. They grant nothing. */
  plannedWork?: readonly string[];
  never: readonly string[];
}

/** Rules every department inherits. */
export const ALL_DEPARTMENTS_NEVER = [
  "grant itself or another department new authority",
  "mark an external action done because a button was clicked",
  "retry an irreversible action without reconciliation",
  "require a paid model API",
  "bypass CAPTCHAs, sign-ins, MFA or bot detection",
] as const;

export const DEPARTMENTS: readonly Department[] = [
  {
    key: "recruitment",
    label: "Recruitment",
    status: "active",
    purpose: "Find, assess and apply to jobs for Walid, and track every application to an outcome.",
    taskKinds: TASK_KINDS,
    externalActions: [
      { key: "read_job_sources", description: "Read public job boards and employers' own careers sites (robots.txt honoured, capped)", gate: "read_only_within_caps" },
      { key: "read_inbox", description: "Read recruiting mail through Gmail's read-only scope, narrow query only", gate: "read_only_within_caps" },
      { key: "draft_follow_up", description: "Draft a follow-up or reply for Walid to send himself", gate: "draft_only" },
      { key: "submit_application", description: "Submit an application on an employer's site", gate: "per_action_approval" },
    ],
    never: ["fabricate qualifications or screening answers", "submit a duplicate application", "contact an employer after a rejection or a request not to follow up", "commit Walid to an interview time"],
  },
  {
    key: "communications",
    label: "Communications",
    status: "planned",
    purpose: "Classify inbound mail and draft replies.",
    taskKinds: [],
    externalActions: [],
    plannedWork: ["classify inbound mail", "draft replies for approval"],
    never: ["send a message without per-message approval", "modify, archive or delete mail"],
  },
  {
    key: "project_intelligence",
    label: "Project intelligence",
    status: "planned",
    purpose: "Summarise the state of Walid's projects from repositories and notes.",
    taskKinds: [],
    externalActions: [],
    plannedWork: ["summarise repository activity", "flag stalled work"],
    never: ["write to a repository or notes store"],
  },
  {
    key: "engineering",
    label: "Engineering",
    status: "planned",
    purpose: "Triage issues and propose fixes.",
    taskKinds: [],
    externalActions: [],
    plannedWork: ["triage issues", "propose fixes on a branch"],
    never: ["push to a default branch", "merge a pull request", "deploy"],
  },
  {
    key: "business_development",
    label: "Business development",
    status: "planned",
    purpose: "Research prospects and draft outreach.",
    taskKinds: [],
    externalActions: [],
    plannedWork: ["research prospects", "draft outreach for approval"],
    never: ["send unsolicited or bulk messages", "contact anyone without per-message approval"],
  },
  {
    key: "client_operations",
    label: "Client operations",
    status: "planned",
    purpose: "Track deliverables and deadlines for clients.",
    taskKinds: [],
    externalActions: [],
    plannedWork: ["track deliverables", "draft client updates for approval"],
    never: ["contact a client without per-message approval", "commit to a deadline or price"],
  },
];

/** The department that owns a task kind, or null if none does. */
export function departmentOf(kind: string, departments: readonly Department[] = DEPARTMENTS): Department | null {
  return departments.find((d) => (d.taskKinds as readonly string[]).includes(kind)) ?? null;
}

/** Throws unless the kind belongs to exactly one department and that department is active. */
export function assertTaskKindRunnable(kind: string, departments: readonly Department[] = DEPARTMENTS): void {
  const owners = departments.filter((d) => (d.taskKinds as readonly string[]).includes(kind));
  if (owners.length !== 1) throw new Error(`Task kind "${kind}" must belong to exactly one department (found ${owners.length}).`);
  if (owners[0]!.status !== "active") throw new Error(`Task kind "${kind}" belongs to the ${owners[0]!.label} department, which is not active.`);
}
