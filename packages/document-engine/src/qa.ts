import type { ContactBlock, CoverLetterContent, QaFinding, ResumeContent } from "@ra/shared";
import { normalizeDashes } from "./render.js";

// Deterministic QA: everything a program can check without judgment. It runs
// before the Opus review (which only sees packages that pass here) and again
// on the API when results are written, so a worker bug cannot wave a package
// through.

export interface QaFact {
  key: string;
  statement: string;
  status: "confirmed" | "inferred" | "unverified";
  resumeSafe: boolean;
  prohibited: boolean;
  periodText: string | null;
}

export interface DeterministicQaInput {
  job: { title: string; employer: string };
  contact: ContactBlock;
  resume: { content: ResumeContent; extractedText: string; pageCount: number };
  coverLetter: { content: CoverLetterContent; extractedText: string } | null;
  /** All facts for the candidate, any status, keyed. */
  facts: QaFact[];
  /** Employers of Walid's other applications: naming one in a letter is a wrong-file error. */
  otherEmployers: string[];
}

const DASHES = /[–—―]/;
const HYPE = /\b(world[- ]class|rockstar|ninja|guru|visionary|passionate|spearheaded|revolutioni[sz]ed|cutting[- ]edge|best[- ]in[- ]class|synerg\w*|thought leader|10x|unparalleled|expert in|mastered)\b/i;
const SENSITIVE_COMMITMENT = /\b(salary|compensation expectation|\$\s?\d|start date|available to start|relocat\w+|security clearance|visa|sponsorship)\b/i;
const SECTION_HEADINGS = ["EXPERIENCE", "EDUCATION", "SKILLS"];

function finding(f: Omit<QaFinding, "fix"> & { fix?: string | null }): QaFinding {
  return { fix: null, ...f };
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

interface Cited {
  document: "resume" | "cover_letter";
  location: string;
  text: string;
  factKeys: string[];
  /** Only claims need a citation; headings such as a role title inherit the entry's. */
  requiresCitation: boolean;
}

function resumeClaims(r: ResumeContent): Cited[] {
  const out: Cited[] = [];
  if (r.summary) out.push({ document: "resume", location: "Summary", text: r.summary.text, factKeys: r.summary.factKeys, requiresCitation: true });
  r.skills.forEach((s) => out.push({ document: "resume", location: `Skills: ${s.label}`, text: s.items.join(", "), factKeys: s.factKeys, requiresCitation: true }));
  r.experience.forEach((e) => {
    out.push({ document: "resume", location: `Experience: ${e.organization}`, text: `${e.organization} ${e.role} ${e.dates ?? ""}`, factKeys: e.factKeys, requiresCitation: true });
    e.bullets.forEach((b, i) => out.push({ document: "resume", location: `Experience: ${e.organization}, bullet ${i + 1}`, text: b.text, factKeys: b.factKeys, requiresCitation: true }));
  });
  r.projects.forEach((p) => {
    out.push({ document: "resume", location: `Projects: ${p.name}`, text: `${p.name} ${p.descriptor ?? ""}`, factKeys: p.factKeys, requiresCitation: true });
    p.bullets.forEach((b, i) => out.push({ document: "resume", location: `Projects: ${p.name}, bullet ${i + 1}`, text: b.text, factKeys: b.factKeys, requiresCitation: true }));
  });
  r.education.forEach((e) => out.push({ document: "resume", location: `Education: ${e.institution}`, text: `${e.degree} ${e.details.join(" ")}`, factKeys: e.factKeys, requiresCitation: true }));
  return out;
}

function letterClaims(c: CoverLetterContent): Cited[] {
  return (c.letter?.paragraphs ?? []).map((p, i) => ({
    document: "cover_letter" as const,
    location: `Paragraph ${i + 1}`,
    text: p.text,
    factKeys: p.factKeys,
    requiresCitation: true,
  }));
}

/** Years and month-year dates written in a string. */
function datesIn(text: string): string[] {
  return [...text.matchAll(/\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?(?:19|20)\d{2}\b/gi)].map((m) => normalize(m[0]));
}

export function deterministicQa(input: DeterministicQaInput): QaFinding[] {
  const findings: QaFinding[] = [];
  const byKey = new Map(input.facts.map((f) => [f.key, f]));

  // 1. Every claim cites facts that exist, are confirmed, allowed on documents, not prohibited.
  const claims = [...resumeClaims(input.resume.content), ...(input.coverLetter ? letterClaims(input.coverLetter.content) : [])];
  for (const claim of claims) {
    if (claim.requiresCitation && claim.factKeys.length === 0) {
      findings.push(finding({ check: "fact_citation", severity: "blocker", document: claim.document, location: claim.location, issue: "Claim cites no verified fact.", fix: "Cite the supporting fact keys or remove the claim." }));
      continue;
    }
    for (const key of claim.factKeys) {
      const fact = byKey.get(key);
      if (!fact) {
        findings.push(finding({ check: "fact_citation", severity: "blocker", document: claim.document, location: claim.location, issue: `Cites unknown fact "${key}".`, fix: "Cite an existing fact key or remove the claim." }));
      } else if (fact.prohibited) {
        findings.push(finding({ check: "prohibited_claim", severity: "blocker", document: claim.document, location: claim.location, issue: `Rests on a prohibited claim (${key}): "${fact.statement}".`, fix: "Remove the claim." }));
      } else if (fact.status !== "confirmed") {
        findings.push(finding({ check: "unverified_fact", severity: "blocker", document: claim.document, location: claim.location, issue: `Rests on a ${fact.status} fact (${key}).`, fix: "Remove the claim, or verify the fact in the profile first." }));
      } else if (!fact.resumeSafe) {
        findings.push(finding({ check: "fact_citation", severity: "blocker", document: claim.document, location: claim.location, issue: `Cites a fact not meant for documents (${key}).`, fix: "Cite a document-safe fact instead." }));
      }
    }
  }

  // 2. Dates on the resume must appear in the facts the entry cites.
  for (const e of [...input.resume.content.experience, ...input.resume.content.education]) {
    const dates = "dates" in e && e.dates ? datesIn(e.dates) : [];
    if (!dates.length) continue;
    const support = normalize(e.factKeys.map((k) => `${byKey.get(k)?.statement ?? ""} ${byKey.get(k)?.periodText ?? ""}`).join(" "));
    for (const d of dates) {
      if (!support.includes(d)) {
        const where = "organization" in e ? `Experience: ${e.organization}` : `Education: ${e.institution}`;
        findings.push(finding({ check: "employment_dates", severity: "blocker", document: "resume", location: where, issue: `Date "${d}" is not stated in the cited facts.`, fix: "Use only dates the facts state, or leave the dates blank." }));
      }
    }
  }

  // 3. Contact details: the rendered PDF must carry the verified header.
  const resumeText = normalize(input.resume.extractedText);
  for (const [label, value] of [["name", input.contact.name], ["email", input.contact.email], ["phone", input.contact.phone]] as const) {
    if (value && !resumeText.includes(normalize(value))) {
      findings.push(finding({ check: "contact", severity: "blocker", document: "resume", location: "Header", issue: `The PDF text does not contain the verified ${label}.`, fix: "Re-render from the verified contact block." }));
    }
  }

  // 3b. The PDF must say what the structured content says: every bullet appears
  // in the extracted text, so a rendering bug cannot ship unreviewed wording.
  const flat = resumeText.replace(/[^a-z0-9]+/g, "");
  const bullets = [...input.resume.content.experience, ...input.resume.content.projects].flatMap((e) => e.bullets.map((b) => b.text));
  const missing = bullets.filter((b) => {
    const key = normalizeDashes(b).toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 40);
    return key.length >= 12 && !flat.includes(key);
  });
  if (missing.length) {
    findings.push(finding({ check: "rendered_content", severity: "blocker", document: "resume", location: null, issue: `${missing.length} bullet(s) are not in the PDF text, starting "${missing[0]!.slice(0, 60)}".`, fix: "Re-render from the structured content." }));
  }

  // 4. ATS readability: the PDF must have real, extractable text with standard headings.
  if (resumeText.length < 400) {
    findings.push(finding({ check: "ats_readability", severity: "blocker", document: "resume", location: null, issue: `Only ${resumeText.length} characters of text could be extracted from the PDF.`, fix: "Render as text, not images." }));
  }
  const missingHeadings = SECTION_HEADINGS.filter((h) => !input.resume.extractedText.toUpperCase().includes(h));
  if (missingHeadings.length) {
    findings.push(finding({ check: "ats_readability", severity: "major", document: "resume", location: null, issue: `Standard section heading(s) missing: ${missingHeadings.join(", ")}.`, fix: "Include the standard sections." }));
  }
  if (input.resume.pageCount > 2) {
    findings.push(finding({ check: "length", severity: "blocker", document: "resume", location: null, issue: `The resume runs ${input.resume.pageCount} pages.`, fix: "Cut to one page." }));
  } else if (input.resume.pageCount === 2) {
    findings.push(finding({ check: "length", severity: "major", document: "resume", location: null, issue: "The resume runs onto a second page.", fix: "Cut the weakest project or bullets to fit one page." }));
  }

  // 5. Em dashes and hype, in the final text of every document.
  const texts: [QaFinding["document"], string][] = [["resume", input.resume.extractedText]];
  if (input.coverLetter) texts.push(["cover_letter", input.coverLetter.extractedText]);
  for (const [document, text] of texts) {
    if (DASHES.test(text)) findings.push(finding({ check: "em_dash", severity: "blocker", document, location: null, issue: "Contains an em or en dash.", fix: "Use a comma, colon or 'to'." }));
    const hype = HYPE.exec(text);
    if (hype) findings.push(finding({ check: "exaggeration", severity: "major", document, location: null, issue: `Exaggerated wording: "${hype[0]}".`, fix: "Say what was done, plainly." }));
  }

  // 6. Cover letter: right employer, no wrong employer, no commitments.
  if (input.coverLetter?.content.letter) {
    const letter = normalize(input.coverLetter.extractedText);
    if (!letter.includes(normalize(input.job.employer))) {
      findings.push(finding({ check: "target_employer", severity: "blocker", document: "cover_letter", location: null, issue: `The letter never names ${input.job.employer}.`, fix: "Address the letter to this employer." }));
    }
    for (const other of input.otherEmployers) {
      if (other && normalize(other) !== normalize(input.job.employer) && letter.includes(normalize(other))) {
        findings.push(finding({ check: "wrong_employer", severity: "blocker", document: "cover_letter", location: null, issue: `The letter names another employer (${other}).`, fix: "Remove text written for a different application." }));
      }
    }
    const body = input.coverLetter.content.letter.paragraphs.map((p) => p.text).join(" ");
    const commitment = SENSITIVE_COMMITMENT.exec(body);
    if (commitment) {
      findings.push(finding({ check: "sensitive_commitment", severity: "blocker", document: "cover_letter", location: null, issue: `Mentions "${commitment[0]}", a commitment only Walid can make.`, fix: "Remove it." }));
    }
    const words = body.split(/\s+/).filter(Boolean).length;
    if (words > 380) findings.push(finding({ check: "length", severity: "minor", document: "cover_letter", location: null, issue: `${words} words.`, fix: "Keep it under 300 words." }));
  }
  return findings;
}

export function qaVerdict(deterministic: QaFinding[], review: { verdict: "pass" | "fail"; findings: QaFinding[] } | null): "passed" | "failed" {
  if (deterministic.some((f) => f.severity === "blocker")) return "failed";
  if (deterministic.filter((f) => f.severity === "major").length >= 2) return "failed";
  if (!review) return "failed";
  if (review.verdict === "fail") return "failed";
  if (review.findings.some((f) => f.severity === "blocker")) return "failed";
  // Majors count together: one from the checks and one from the reviewer is two.
  const majors = [...deterministic, ...review.findings].filter((f) => f.severity === "major").length;
  if (majors >= 2) return "failed";
  return "passed";
}

/** The deterministic gate that decides whether the Opus review runs at all. */
export function passesDeterministicGate(findings: QaFinding[]): boolean {
  return !findings.some((f) => f.severity === "blocker") && findings.filter((f) => f.severity === "major").length < 2;
}
