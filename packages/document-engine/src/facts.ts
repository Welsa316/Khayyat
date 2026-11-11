import { sha256 } from "./context.js";
import type { ParsedPreferences, ParsedTruthFile } from "./truth-file.js";

// The verified fact store that every generated document must cite. Facts are
// derived deterministically from Walid's own documents; each gets a stable key
// (project.rewardsdesk.claim.2) so a resume bullet can name exactly which
// recorded fact it rests on, and QA can check that it exists and is allowed.

export type FactCategory =
  | "contact"
  | "education"
  | "employment"
  | "client_project"
  | "personal_project"
  | "collaborative_project"
  | "skill"
  | "certification"
  | "accomplishment"
  | "work_authorization"
  | "preference"
  | "other";

export interface CandidateFact {
  factKey: string;
  category: FactCategory;
  subject: string | null;
  statement: string;
  status: "confirmed" | "inferred" | "unverified";
  evidenceLabels: string[];
  source: "truth_file" | "master_resume" | "application_preferences" | "dashboard";
  /** May appear on a resume or cover letter (contact street address may not, for example). */
  resumeSafe: boolean;
  /** A statement documents must never make. */
  prohibited: boolean;
  periodText: string | null;
  sortOrder: number;
}

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

function projectCategory(section: string, ownership: string | null, labels: string[]): FactCategory {
  if (labels.includes("COLLABORATIVE") || /collaborat|shared|50\/50/i.test(ownership ?? "")) return "collaborative_project";
  if (/client|commercial/i.test(section)) return "client_project";
  if (/personal|operational/i.test(section)) return "personal_project";
  return "other";
}

export function deriveCandidateFacts(truth: ParsedTruthFile, prefs: ParsedPreferences): CandidateFact[] {
  const facts: CandidateFact[] = [];
  let order = 0;
  const add = (f: Omit<CandidateFact, "sortOrder" | "evidenceLabels" | "periodText" | "resumeSafe" | "prohibited" | "status" | "source"> &
    Partial<Pick<CandidateFact, "evidenceLabels" | "periodText" | "resumeSafe" | "prohibited" | "status" | "source">>) => {
    if (!f.statement.trim()) return;
    facts.push({
      evidenceLabels: [],
      periodText: null,
      resumeSafe: true,
      prohibited: false,
      status: "confirmed",
      source: "truth_file",
      ...f,
      statement: f.statement.trim(),
      sortOrder: order++,
    });
  };

  const p = truth.profile;
  if (p.fullName) add({ factKey: "contact.name", category: "contact", subject: null, statement: p.fullName });
  if (p.email) add({ factKey: "contact.email", category: "contact", subject: null, statement: p.email, evidenceLabels: ["USER-CONFIRMED"] });
  if (p.phone) add({ factKey: "contact.phone", category: "contact", subject: null, statement: p.phone });
  if (p.city) add({ factKey: "contact.location", category: "contact", subject: null, statement: [p.city, p.region].filter(Boolean).join(", ") });
  if (p.streetAddress) {
    add({
      factKey: "contact.address",
      category: "contact",
      subject: null,
      statement: [p.streetAddress, p.city, p.region, p.postalCode].filter(Boolean).join(", "),
      resumeSafe: false, // for application forms only; resumes show city and state
    });
  }
  if (p.portfolioUrl) add({ factKey: "contact.portfolio", category: "contact", subject: null, statement: p.portfolioUrl });
  if (p.githubUrl) add({ factKey: "contact.github", category: "contact", subject: null, statement: p.githubUrl });
  if (p.linkedinUrl) add({ factKey: "contact.linkedin", category: "contact", subject: null, statement: p.linkedinUrl });

  if (p.education) {
    const e = p.education;
    add({
      factKey: "education.degree",
      category: "education",
      subject: e.institution,
      statement: `${e.degree}${e.fieldOfStudy ? `, ${e.fieldOfStudy}` : ""}, ${e.institution}${e.endText ? `, ${e.endText}` : ""}`,
      periodText: e.endText,
    });
    if (e.gpa != null) add({ factKey: "education.gpa", category: "education", subject: e.institution, statement: `GPA ${e.gpa.toFixed(2)}` });
  }
  if (prefs.educationStart) {
    add({ factKey: "education.start", category: "education", subject: p.education?.institution ?? null, statement: `Started ${prefs.educationStart}`, source: "application_preferences", resumeSafe: false });
  }
  if (prefs.graduationDate) {
    add({ factKey: "education.graduation", category: "education", subject: p.education?.institution ?? null, statement: `Graduated ${prefs.graduationDate}`, source: "application_preferences" });
  }
  if (p.citizenship) add({ factKey: "work_authorization.citizenship", category: "work_authorization", subject: null, statement: p.citizenship });
  if (p.languages) add({ factKey: "skill.languages_spoken", category: "skill", subject: null, statement: `Languages: ${p.languages}` });

  if (prefs.freelanceHeading) {
    add({
      factKey: "employment.freelance",
      category: "employment",
      subject: "Independent (paid client work)",
      statement: prefs.freelanceHeading,
      source: "application_preferences",
      evidenceLabels: ["USER-CONFIRMED"],
      periodText: /\((.+)\)/.exec(prefs.freelanceHeading)?.[1] ?? null,
    });
  }

  const venasity = truth.projects.find((pr) => /venasity/i.test(pr.name));
  if (venasity) {
    add({
      factKey: "employment.venasity_cofounder",
      category: "employment",
      subject: venasity.name,
      statement: `Co-founder of ${venasity.name}; collaborative venture, never presented as sole ownership`,
      evidenceLabels: venasity.evidenceLabels,
    });
  }
  const tutoring = truth.sections.find((s) => /tutoring experience/i.test(s.title));
  if (tutoring) {
    add({
      factKey: "employment.tutoring",
      category: "employment",
      subject: "SAHA / Kumon",
      statement: "Tutor through SAHA / Kumon: K-12 math, science, computer science and standardized-test preparation",
      evidenceLabels: ["USER-CONFIRMED"],
    });
    if (/ACT\/HSPT/i.test(tutoring.body)) {
      add({
        factKey: "accomplishment.tutoring_test_scores",
        category: "accomplishment",
        subject: "SAHA / Kumon",
        statement: "ACT/HSPT score improvement of about 15-20% (DO-NOT-OVERSTATE: use only once Walid confirms how it was measured)",
        status: "unverified",
      });
    }
  }

  for (const project of truth.projects) {
    const key = `project.${slug(project.slug || project.name)}`;
    const category = projectCategory(project.section, project.ownership, project.evidenceLabels);
    const labels = project.evidenceLabels;
    if (project.summary) add({ factKey: `${key}.summary`, category, subject: project.name, statement: project.summary, evidenceLabels: labels });
    if (project.classification) add({ factKey: `${key}.classification`, category, subject: project.name, statement: `Classification: ${project.classification}`, evidenceLabels: labels });
    add({ factKey: `${key}.section`, category, subject: project.name, statement: `Listed in the truth file under: ${project.section}`, evidenceLabels: labels });
    if (project.ownership) add({ factKey: `${key}.ownership`, category, subject: project.name, statement: `Ownership: ${project.ownership}`, evidenceLabels: labels });
    if (project.status) add({ factKey: `${key}.status`, category, subject: project.name, statement: `Status: ${project.status}`, evidenceLabels: labels });
    if (project.stack.length) {
      add({ factKey: `${key}.stack`, category, subject: project.name, statement: `Stack: ${project.stack.map((s) => s.name).join(", ")}`, evidenceLabels: labels });
    }
    project.safeClaims.forEach((claim, i) => add({ factKey: `${key}.claim.${i + 1}`, category, subject: project.name, statement: claim, evidenceLabels: labels }));
    project.prohibitedClaims.forEach((claim, i) =>
      add({ factKey: `${key}.prohibited.${i + 1}`, category, subject: project.name, statement: claim, evidenceLabels: labels, resumeSafe: false, prohibited: true }),
    );
  }

  for (const skill of truth.skills) {
    add({
      factKey: `skill.${slug(skill.name)}`,
      category: "skill",
      subject: skill.group,
      statement:
        skill.supportLevel === "strong_recent"
          ? `${skill.name} (strongly supported by recent work)`
          : `${skill.name} (platform exposure only; do not present as hands-on ownership)`,
      evidenceLabels: skill.supportLevel === "strong_recent" ? ["CODE-VERIFIED"] : [],
    });
  }

  for (const [label, value] of Object.entries(prefs.standingAnswers)) {
    const clean = value.replace(/\*\*/g, "");
    add({
      factKey: `preference.${slug(label)}`,
      category: label.toLowerCase().startsWith("work authorization") ? "work_authorization" : "preference",
      subject: label,
      statement: clean,
      source: "application_preferences",
      resumeSafe: false,
      // An answer the file itself marks as open is recorded, never used.
      status: /unanswered|unknown|tbd|confirm with walid/i.test(clean) ? "unverified" : "confirmed",
    });
  }
  return dedupeKeys(facts);
}

function dedupeKeys(facts: CandidateFact[]): CandidateFact[] {
  const seen = new Map<string, number>();
  return facts.map((f) => {
    const n = seen.get(f.factKey) ?? 0;
    seen.set(f.factKey, n + 1);
    return n === 0 ? f : { ...f, factKey: `${f.factKey}_${n + 1}` };
  });
}

/** A profile version is the hash of everything a document could cite. */
export function profileHash(facts: Pick<CandidateFact, "factKey" | "statement" | "status" | "prohibited" | "resumeSafe">[]): string {
  const canonical = [...facts]
    .sort((a, b) => a.factKey.localeCompare(b.factKey))
    .map((f) => `${f.factKey}\u0000${f.statement}\u0000${f.status}\u0000${f.prohibited}\u0000${f.resumeSafe}`)
    .join("\n");
  return sha256(canonical);
}

/** The facts a document may cite: confirmed, allowed on documents, not prohibited. */
export function citableFacts<T extends Pick<CandidateFact, "status" | "resumeSafe" | "prohibited">>(facts: T[]): T[] {
  return facts.filter((f) => f.status === "confirmed" && f.resumeSafe && !f.prohibited);
}
