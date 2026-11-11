import type { ContactBlock, CoverLetterContent, ResumeContent } from "@ra/shared";
import { describe, expect, it } from "vitest";
import { deterministicQa, passesDeterministicGate, qaVerdict, type QaFact } from "./qa.js";
import { coverLetterToText, renderCoverLetterHtml, renderResumeHtml, resumeToText } from "./render.js";

const contact: ContactBlock = { name: "Jane Example", location: "Springfield, IL", phone: "(555) 000-0000", email: "jane@example.test", links: ["jane.example"] };

const facts: QaFact[] = [
  { key: "education.degree", statement: "B.S. Computer Science, Example University, May 2026", status: "confirmed", resumeSafe: true, prohibited: false, periodText: "May 2026" },
  { key: "employment.freelance", statement: "Freelance Developer (paid work since 2025)", status: "confirmed", resumeSafe: true, prohibited: false, periodText: "paid work since 2025" },
  { key: "project.widget.claim.1", statement: "Built a widget tracker.", status: "confirmed", resumeSafe: true, prohibited: false, periodText: null },
  { key: "project.widget.stack", statement: "Stack: Vue 3, Express, PostgreSQL", status: "confirmed", resumeSafe: true, prohibited: false, periodText: null },
  { key: "project.widget.prohibited.1", statement: "the client dispute", status: "confirmed", resumeSafe: false, prohibited: true, periodText: null },
  { key: "accomplishment.scores", statement: "Raised test scores 20%", status: "unverified", resumeSafe: true, prohibited: false, periodText: null },
];

function resume(over: Partial<ResumeContent> = {}): ResumeContent {
  return {
    strategy: "Software master resume; lead with client work.",
    summary: null,
    skills: [{ label: "Frameworks", items: ["Vue 3", "Express", "PostgreSQL"], factKeys: ["project.widget.stack"] }],
    experience: [
      {
        organization: "Independent (paid client work)",
        role: "Freelance Developer",
        location: null,
        dates: "2025 to Present",
        factKeys: ["employment.freelance"],
        bullets: [{ text: "Built a widget tracker for a paying client using Vue 3, Express and PostgreSQL.", factKeys: ["project.widget.claim.1", "project.widget.stack"] }],
      },
    ],
    projects: [],
    education: [{ institution: "Example University", degree: "B.S. Computer Science", location: null, dates: "May 2026", details: [], factKeys: ["education.degree"] }],
    omitted: [],
    ...over,
  };
}

const letter: CoverLetterContent = {
  needed: true,
  reason: "Stretch role",
  letter: {
    greeting: "Dear Hiring Manager,",
    paragraphs: [{ text: "Acme's widget platform is close to the widget tracker I built for a paying client.", factKeys: ["project.widget.claim.1"] }],
    closing: "Sincerely,",
  },
};

/** Stand-in for pdftotext output: the rendered text plus filler to clear the length floor. */
function extracted(r: ResumeContent) {
  return `${resumeToText(contact, r)}\n${"Relevant coursework and projects. ".repeat(12)}`;
}

function qa(over: { resume?: ResumeContent; text?: string; pages?: number; letter?: CoverLetterContent | null; letterText?: string; others?: string[] } = {}) {
  const r = over.resume ?? resume();
  const l = over.letter === undefined ? letter : over.letter;
  return deterministicQa({
    job: { title: "Software Engineer I", employer: "Acme" },
    contact,
    resume: { content: r, extractedText: over.text ?? extracted(r), pageCount: over.pages ?? 1 },
    coverLetter: l ? { content: l, extractedText: over.letterText ?? `Acme\n${coverLetterToText(contact, l.letter!)}` } : null,
    facts,
    otherEmployers: over.others ?? ["Globex"],
  });
}

const blockers = (f: ReturnType<typeof qa>) => f.filter((x) => x.severity === "blocker").map((x) => x.check);

describe("document rendering", () => {
  it("renders a single-column resume whose header comes from the verified contact block", () => {
    const html = renderResumeHtml(contact, resume());
    expect(html).toContain("<h1>Jane Example</h1>");
    expect(html).toContain("jane@example.test");
    expect(html).not.toMatch(/<img|<table|<svg/);
    expect(html.match(/<h2>/g)).toHaveLength(3);
  });

  it("escapes model text and removes em dashes before printing", () => {
    const html = renderResumeHtml(contact, resume({ summary: { text: "Ships <script>x</script> fast — reliably", factKeys: ["project.widget.claim.1"] } }));
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/—/);
  });

  it("addresses the cover letter to the job's employer and role", () => {
    const html = renderCoverLetterHtml(contact, { title: "Software Engineer I", employer: "Acme" }, letter.letter!, new Date("2026-11-12T15:00:00Z"));
    expect(html).toContain("Acme<br>Re: Software Engineer I");
    expect(html).toContain("November 12, 2026");
  });
});

describe("deterministic document QA", () => {
  it("passes a clean, fully cited package", () => {
    const findings = qa();
    expect(blockers(findings)).toEqual([]);
    expect(passesDeterministicGate(findings)).toBe(true);
  });

  it("blocks a claim with no citation and a citation to a fact that does not exist", () => {
    const r = resume();
    r.experience[0]!.bullets.push({ text: "Led a team of five engineers.", factKeys: [] });
    r.experience[0]!.bullets.push({ text: "Cut costs 40%.", factKeys: ["project.widget.claim.99"] });
    expect(blockers(qa({ resume: r }))).toEqual(["fact_citation", "fact_citation"]);
  });

  it("blocks claims that rest on prohibited or unverified facts", () => {
    const r = resume();
    r.experience[0]!.bullets.push({ text: "Resolved a client dispute.", factKeys: ["project.widget.prohibited.1"] });
    r.experience[0]!.bullets.push({ text: "Raised test scores 20%.", factKeys: ["accomplishment.scores"] });
    expect(blockers(qa({ resume: r }))).toEqual(["prohibited_claim", "unverified_fact"]);
  });

  it("blocks employment dates the cited facts do not state", () => {
    const r = resume();
    r.experience[0]!.dates = "Jan 2023 to Present";
    const found = qa({ resume: r });
    expect(blockers(found)).toContain("employment_dates");
    expect(found.find((f) => f.check === "employment_dates")!.issue).toMatch(/jan 2023/);
  });

  it("blocks a PDF that lost the verified email or has no extractable text", () => {
    expect(blockers(qa({ text: extracted(resume()).replace("jane@example.test", "jane@exampel.test") }))).toContain("contact");
    expect(blockers(qa({ text: "" }))).toContain("ats_readability");
  });

  it("blocks em dashes in the final text and flags hype", () => {
    const found = qa({ text: `${extracted(resume())}\nBuilt things — quickly. Passionate engineer.` });
    expect(blockers(found)).toContain("em_dash");
    expect(found.some((f) => f.check === "exaggeration" && f.severity === "major")).toBe(true);
  });

  it("blocks a cover letter that names another applicant's employer or commits to salary", () => {
    const wrong: CoverLetterContent = {
      ...letter,
      letter: { ...letter.letter!, paragraphs: [{ text: "I would love to bring this to Globex, at a salary of $90,000.", factKeys: ["project.widget.claim.1"] }] },
    };
    const found = blockers(qa({ letter: wrong, letterText: `Acme\n${coverLetterToText(contact, wrong.letter!)}` }));
    expect(found).toEqual(expect.arrayContaining(["wrong_employer", "sensitive_commitment"]));
  });

  it("blocks a PDF whose text does not match the reviewed content", () => {
    const text = extracted(resume()).replace("Built a widget tracker for a paying client", "Led a team of eight engineers");
    expect(blockers(qa({ text }))).toContain("rendered_content");
  });

  it("treats a second page as major and three pages as a blocker", () => {
    expect(qa({ pages: 2 }).find((f) => f.check === "length")!.severity).toBe("major");
    expect(blockers(qa({ pages: 3 }))).toContain("length");
  });

  it("counts majors from the checks and the reviewer together", () => {
    const major = (check: string) => ({ check, severity: "major" as const, document: "resume" as const, location: null, issue: "x", fix: null });
    expect(qaVerdict([major("length")], { verdict: "pass", findings: [major("faithfulness")] })).toBe("failed");
    expect(qaVerdict([major("length")], { verdict: "pass", findings: [] })).toBe("passed");
  });

  it("never passes a package without the independent review", () => {
    expect(qaVerdict([], null)).toBe("failed");
    expect(qaVerdict([], { verdict: "pass", findings: [] })).toBe("passed");
    expect(qaVerdict([], { verdict: "pass", findings: [{ check: "faithfulness", severity: "blocker", document: "resume", location: null, issue: "x", fix: null }] })).toBe("failed");
  });
});
