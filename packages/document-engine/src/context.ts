import { createHash } from "node:crypto";

// Builds the text context handed to agents from database rows. Deterministic
// and PII-free where possible: recruiters never see contact details.

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export interface SnapshotInput {
  education: { degree: string; fieldOfStudy: string | null; institution: string; endDate: string | null; gpa: number | null }[];
  employment: { title: string; organization: string; periodText: string | null }[];
  strongSkills: { name: string; group: string | null }[];
  projects: { name: string; ownership: string | null; status: string | null; resumePriority: string | null }[];
  attributes: { key: string; value: string | null; status: string }[];
}

/** A compact, contact-free candidate summary for recruiter triage. */
export function buildCandidateSnapshot(input: SnapshotInput): string {
  const skillsByGroup = new Map<string, string[]>();
  for (const s of input.strongSkills) {
    const group = s.group ?? "Other";
    skillsByGroup.set(group, [...(skillsByGroup.get(group) ?? []), s.name]);
  }
  const lines = [
    "Early-career candidate. Under ~1 year of overall PAID professional experience; never count coursework as professional years.",
    ...input.education.map(
      (e) => `Education: ${e.degree} ${e.fieldOfStudy ?? ""}, ${e.institution}${e.endDate ? ` (graduated ${e.endDate})` : ""}${e.gpa ? `, GPA ${e.gpa}` : ""}`,
    ),
    ...input.employment.map((e) => `Work: ${e.title} — ${e.organization}${e.periodText ? ` (${e.periodText})` : ""}`),
    "Strongly supported skills (recent real projects):",
    ...[...skillsByGroup].map(([group, names]) => `  ${group}: ${names.join(", ")}`),
    "Top projects (ownership / status):",
    ...input.projects
      .filter((p) => /very high|high/i.test(p.resumePriority ?? ""))
      .map((p) => `  ${p.name} — ${p.ownership ?? "ownership not stated"}; ${p.status ?? "status not stated"}`),
    "Knockout facts:",
    ...input.attributes.map((a) => `  ${a.key}: ${a.status === "unknown" ? "UNKNOWN (do not assume)" : a.value}`),
  ];
  return lines.join("\n");
}

export interface CompensationCategory {
  minHourlyRate: number | null;
  minHourlyRateWithMedical: number | null;
  minAnnualSalaryFullTime: number | null;
  partTimeMinHourlyWithMedical: number | null;
  lightPresenceRelocationFloor: number | null;
  fullRelocationFloor: number | null;
  requireMedicalForPartTime: boolean;
}

const money = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${n}`);

/** The category's configured floors, stated as rules the auditor must apply. */
export function describeCompensationRules(c: CompensationCategory): string {
  const rules: string[] = [];
  if (c.minHourlyRate != null) rules.push(`Standard floor: $${c.minHourlyRate}/hr (full-time target band starts ~${c.minAnnualSalaryFullTime ? money(c.minAnnualSalaryFullTime) : "n/a"}/yr).`);
  if (c.minHourlyRateWithMedical != null)
    rules.push(`The floor drops to $${c.minHourlyRateWithMedical}/hr ONLY when employer health insurance is CONFIRMED → compensationAssessment "admitted_on_confirmed_medical". Without confirmed medical the standard floor applies.`);
  if (c.partTimeMinHourlyWithMedical != null)
    rules.push(`Permanent part-time ranks equal to full-time when it has employer medical and ~$${c.partTimeMinHourlyWithMedical}/hr${c.requireMedicalForPartTime ? "; part-time without medical is out of scope" : ""}. Do not judge part-time on annual totals.`);
  if (c.lightPresenceRelocationFloor != null)
    rules.push(`Out-of-state LIGHT presence (keeps living in Kenner; occasional/quarterly on-site): floor ${money(c.lightPresenceRelocationFloor)}/yr, ranks below an equivalent local or remote role.`);
  if (c.fullRelocationFloor != null) rules.push(`Out-of-state full-time onsite or real multi-day hybrid (a move): floor ${money(c.fullRelocationFloor)}/yr; under that it is out of scope.`);
  rules.push("US-remote is unaffected by relocation floors. Unlisted pay is NOT a rejection: mark compensationAssessment \"unlisted\".");
  return rules.join("\n");
}

export function describeLocationRules(places: { kind: string; place: string }[]): string {
  const metro = places.filter((p) => p.kind === "primary_metro").map((p) => p.place);
  const secondary = places.filter((p) => p.kind === "secondary_commute").map((p) => p.place);
  return [
    `Home: Kenner, Louisiana. Local metro: ${metro.join(", ") || "(not configured)"}.`,
    secondary.length ? `Secondary (only when unusually strong; state the real distance): ${secondary.join(", ")}.` : "",
    "US-remote roles are in scope at any pay level. Never assume willingness to relocate.",
    "Quote the posting's own words about on-site expectations; if unclear, assume the stricter bucket.",
  ]
    .filter(Boolean)
    .join("\n");
}
