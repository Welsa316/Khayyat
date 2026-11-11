import type { ContactBlock, CoverLetterContent, ResumeContent } from "@ra/shared";

// Deterministic Harvard-style rendering: single column, standard section
// headings, consistent dates, a serif text face, no graphics. The model never
// touches layout or the contact header, so neither can drift between
// applications. Output is HTML that headless Chrome prints to a text PDF.

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Dashes ATS parsers and Walid's style rules reject, replaced for display safety. */
export function normalizeDashes(text: string): string {
  return text.replace(/\s*[—―]\s*/g, ", ").replace(/(\d)\s*–\s*(\d|Present|present)/g, "$1 to $2").replace(/–/g, "-");
}

const STYLE = `
@page { size: Letter; margin: 0.55in 0.6in; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; }
body { margin: 0; font-family: "Times New Roman", Times, Georgia, serif; font-size: 10.5pt; line-height: 1.28; color: #000; }
h1 { font-size: 17pt; font-weight: 700; text-align: center; margin: 0 0 2pt; letter-spacing: 0.02em; }
.contact { text-align: center; font-size: 10pt; margin: 0 0 8pt; }
h2 { font-size: 10.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; margin: 9pt 0 3pt; padding-bottom: 1.5pt; border-bottom: 0.75pt solid #000; }
.entry { margin: 0 0 5pt; break-inside: avoid; }
.row { display: flex; justify-content: space-between; gap: 12pt; }
.org { font-weight: 700; }
.role { font-style: italic; }
.right { text-align: right; white-space: nowrap; }
ul { margin: 1.5pt 0 0; padding-left: 14pt; }
li { margin: 0 0 1pt; }
p { margin: 0 0 7pt; }
.skills div { margin: 0 0 1.5pt; }
.letter { font-size: 11pt; line-height: 1.4; }
.letter .date, .letter .recipient { margin: 0 0 10pt; }
`;

/** Fit levels for one page: never below 9.75pt text or 0.45in margins. */
export const RESUME_FIT_LEVELS = [
  { font: 10.5, line: 1.28, margin: "0.55in 0.6in", gap: 9 },
  { font: 10.25, line: 1.24, margin: "0.5in 0.55in", gap: 7.5 },
  { font: 10, line: 1.2, margin: "0.48in 0.5in", gap: 6.5 },
  { font: 9.75, line: 1.17, margin: "0.45in 0.5in", gap: 5.5 },
] as const;

function page(title: string, body: string, fit: number = 0): string {
  const f = RESUME_FIT_LEVELS[Math.max(0, Math.min(fit, RESUME_FIT_LEVELS.length - 1))]!;
  const fitCss = fit > 0 ? `@page { margin: ${f.margin}; } body { font-size: ${f.font}pt; line-height: ${f.line}; } h2 { font-size: ${f.font}pt; margin-top: ${f.gap}pt; } .entry { margin-bottom: ${Math.max(3, f.gap - 4)}pt; }` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}${fitCss}</style></head><body>${body}</body></html>`;
}

function contactHeader(c: ContactBlock): string {
  const parts = [c.location, c.phone, c.email, ...c.links].filter((p): p is string => Boolean(p)).map(escapeHtml);
  return `<h1>${escapeHtml(c.name)}</h1><div class="contact">${parts.join(" &nbsp;|&nbsp; ")}</div>`;
}

const t = (s: string) => escapeHtml(normalizeDashes(s));

export function renderResumeHtml(contact: ContactBlock, r: ResumeContent, fit = 0): string {
  const sections: string[] = [];
  if (r.summary) sections.push(`<h2>Summary</h2><p>${t(r.summary.text)}</p>`);
  if (r.education.length) {
    sections.push(
      `<h2>Education</h2>` +
        r.education
          .map(
            (e) => `<div class="entry"><div class="row"><span class="org">${t(e.institution)}</span><span class="right">${t(e.location ?? "")}</span></div>
<div class="row"><span>${t(e.degree)}</span><span class="right">${t(e.dates ?? "")}</span></div>${
              e.details.length ? `<ul>${e.details.map((d) => `<li>${t(d)}</li>`).join("")}</ul>` : ""
            }</div>`,
          )
          .join(""),
    );
  }
  if (r.experience.length) {
    sections.push(
      `<h2>Experience</h2>` +
        r.experience
          .map(
            (e) => `<div class="entry"><div class="row"><span class="org">${t(e.organization)}</span><span class="right">${t(e.location ?? "")}</span></div>
<div class="row"><span class="role">${t(e.role)}</span><span class="right">${t(e.dates ?? "")}</span></div>${
              e.bullets.length ? `<ul>${e.bullets.map((b) => `<li>${t(b.text)}</li>`).join("")}</ul>` : ""
            }</div>`,
          )
          .join(""),
    );
  }
  if (r.projects.length) {
    sections.push(
      `<h2>Projects</h2>` +
        r.projects
          .map(
            (p) => `<div class="entry"><div class="row"><span><span class="org">${t(p.name)}</span>${p.descriptor ? `: ${t(p.descriptor)}` : ""}</span></div>${
              p.bullets.length ? `<ul>${p.bullets.map((b) => `<li>${t(b.text)}</li>`).join("")}</ul>` : ""
            }</div>`,
          )
          .join(""),
    );
  }
  if (r.skills.length) {
    sections.push(`<h2>Skills</h2><div class="skills">${r.skills.map((s) => `<div><span class="org">${t(s.label)}:</span> ${t(s.items.join(", "))}</div>`).join("")}</div>`);
  }
  return page(`${contact.name} Resume`, contactHeader(contact) + sections.join(""), fit);
}

export function renderCoverLetterHtml(contact: ContactBlock, job: { title: string; employer: string }, letter: NonNullable<CoverLetterContent["letter"]>, date: Date): string {
  const when = date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Chicago" });
  const body = `${contactHeader(contact)}<div class="letter">
<div class="date">${escapeHtml(when)}</div>
<div class="recipient">${t(job.employer)}<br>Re: ${t(job.title)}</div>
<p>${t(letter.greeting)}</p>
${letter.paragraphs.map((p) => `<p>${t(p.text)}</p>`).join("\n")}
<p>${t(letter.closing)}<br>${escapeHtml(contact.name)}</p></div>`;
  return page(`${contact.name} Cover Letter`, body);
}

/** Plain text of a resume, used for QA before a PDF exists and as the stored content_md. */
export function resumeToText(contact: ContactBlock, r: ResumeContent): string {
  const lines = [contact.name, [contact.location, contact.phone, contact.email, ...contact.links].filter(Boolean).join(" | "), ""];
  if (r.summary) lines.push("SUMMARY", r.summary.text, "");
  if (r.education.length) {
    lines.push("EDUCATION");
    for (const e of r.education) lines.push(`${e.institution}${e.location ? `, ${e.location}` : ""}`, `${e.degree}${e.dates ? ` (${e.dates})` : ""}`, ...e.details.map((d) => `- ${d}`));
    lines.push("");
  }
  if (r.experience.length) {
    lines.push("EXPERIENCE");
    for (const e of r.experience) lines.push(`${e.organization}: ${e.role}${e.dates ? ` (${e.dates})` : ""}`, ...e.bullets.map((b) => `- ${b.text}`));
    lines.push("");
  }
  if (r.projects.length) {
    lines.push("PROJECTS");
    for (const p of r.projects) lines.push(`${p.name}${p.descriptor ? `: ${p.descriptor}` : ""}`, ...p.bullets.map((b) => `- ${b.text}`));
    lines.push("");
  }
  if (r.skills.length) lines.push("SKILLS", ...r.skills.map((s) => `${s.label}: ${s.items.join(", ")}`));
  return lines.join("\n");
}

export function coverLetterToText(contact: ContactBlock, letter: NonNullable<CoverLetterContent["letter"]>): string {
  return [letter.greeting, "", ...letter.paragraphs.map((p) => p.text), "", letter.closing, contact.name].join("\n");
}
