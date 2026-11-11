import { existsSync } from "node:fs";
import { deterministicQa, renderResumeHtml, type QaFact } from "@ra/document-engine";
import type { ContactBlock, ResumeContent } from "@ra/shared";
import { describe, expect, it } from "vitest";
import { CHROME_BIN } from "../chrome/cdp.js";
import { renderPdf } from "./render-pdf.js";

const ready = existsSync(CHROME_BIN) && existsSync("/opt/homebrew/bin/pdftotext");

const contact: ContactBlock = { name: "Jane Example", location: "Springfield, IL", phone: "(555) 000-0000", email: "jane@example.test", links: ["jane.example", "github.com/jane"] };
const facts: QaFact[] = [
  { key: "education.degree", statement: "B.S. Computer Science, Example University, May 2026", status: "confirmed", resumeSafe: true, prohibited: false, periodText: "May 2026" },
  { key: "employment.freelance", statement: "Freelance Developer (paid work since 2025)", status: "confirmed", resumeSafe: true, prohibited: false, periodText: "paid work since 2025" },
  { key: "project.widget.claim.1", statement: "Built a widget tracker with role-based access and audit trails.", status: "confirmed", resumeSafe: true, prohibited: false, periodText: null },
  { key: "project.widget.stack", statement: "Stack: Vue 3, Express, PostgreSQL, Stripe", status: "confirmed", resumeSafe: true, prohibited: false, periodText: null },
];
const resume: ResumeContent = {
  strategy: "Software master resume.",
  summary: { text: "Computer science graduate who builds and ships full-stack web applications for paying clients.", factKeys: ["education.degree", "employment.freelance"] },
  skills: [
    { label: "Frontend", items: ["Vue 3", "TypeScript"], factKeys: ["project.widget.stack"] },
    { label: "Backend and data", items: ["Express", "PostgreSQL", "Stripe"], factKeys: ["project.widget.stack"] },
  ],
  experience: [
    {
      organization: "Independent (paid client work)",
      role: "Freelance Developer",
      location: "Remote",
      dates: "2025 to Present",
      factKeys: ["employment.freelance"],
      bullets: [
        { text: "Built a widget tracker with role-based access and audit trails for a paying client.", factKeys: ["project.widget.claim.1"] },
        { text: "Implemented the backend in Express and PostgreSQL with Stripe payments.", factKeys: ["project.widget.stack"] },
      ],
    },
  ],
  projects: [],
  education: [{ institution: "Example University", degree: "B.S. Computer Science", location: "Springfield, IL", dates: "May 2026", details: ["GPA 3.50"], factKeys: ["education.degree"] }],
  omitted: [],
};

describe.skipIf(!ready)("PDF rendering (headless Chrome + pdftotext)", () => {
  it("produces a one-page, text-extractable PDF that passes deterministic QA", async () => {
    const rendered = await renderPdf(renderResumeHtml(contact, resume));
    expect(Buffer.from(rendered.pdfBase64, "base64").subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(rendered.pageCount).toBe(1);
    expect(rendered.extractedText).toMatch(/Jane Example/);
    expect(rendered.extractedText).toMatch(/jane@example\.test/);
    expect(rendered.extractedText.toUpperCase()).toMatch(/EXPERIENCE[\s\S]*SKILLS/);
    // The renderer turned "2025 to Present" into text an ATS reads; no dashes survive.
    expect(rendered.extractedText).not.toMatch(/[–—]/);
    const findings = deterministicQa({
      job: { title: "Software Engineer I", employer: "Acme" },
      contact,
      resume: { content: resume, extractedText: rendered.extractedText, pageCount: rendered.pageCount },
      coverLetter: null,
      facts,
      otherEmployers: [],
    });
    expect(findings.filter((f) => f.severity === "blocker")).toEqual([]);
  }, 60_000);
});
