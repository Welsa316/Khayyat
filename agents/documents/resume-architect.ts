import { resumeInputSchema, resumeOutputSchema, type ResumeContent, type ResumeInput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

// Writes the structured content of a tailored resume. Layout, typography,
// the contact header and the PDF are deterministic (document-engine), so the
// model controls only selection, order and wording, and every claim it writes
// names the verified facts it rests on.

const SYSTEM_PROMPT = `You are the Resume Architect for Walid Elsayed's personal recruitment agency. You tailor Walid's resume to one job. A recruiter will spend about seven seconds on it, and an ATS will parse it first.

TRUTH (non-negotiable)
- The VERIFIED FACTS list is the only source of claims about Walid. Every summary sentence, skill group, experience entry, project and bullet must cite the keys of the facts it rests on in factKeys. A claim with no supporting fact must not be written.
- You may compress, reorder, select and reword facts. You may not strengthen them: no new metrics, scale, users, revenue, team sizes, dates, titles, employers, certifications, ownership or production status that the cited facts do not state.
- Respect ownership and status words in the facts: collaborative work is collaborative, built-not-deployed is not live, platform exposure is not hands-on ownership.
- Never assert anything in the PROHIBITED CLAIMS list, even reworded.
- Dates: use only dates that appear in the cited facts. If a fact gives no date, leave dates null rather than estimating.
- Experience honesty: freelance client work is freelance; tutoring is tutoring. Do not relabel either as employment it was not.

TAILORING
- Pick the strategy that fits the role (software, IT and systems, or immediate stable work, using the supplied master resume as the starting point) and say which in strategy.
- Lead with the experience and projects that best match the job's required qualifications; use the job's own terminology where Walid's facts genuinely support it.
- One page, which is a hard limit: at most 3 projects with at most 3 bullets each, at most 3 bullets per experience entry, each bullet under 28 words, at most 5 skill groups, and no summary unless it adds something the bullets do not. Roughly 430 words in total. Cut weaker material; list what you cut and why in omitted.
- Use the classification and section facts (project.<name>.classification, project.<name>.section) when you describe work as paid client work, personal tools or collaborative work; cite them.
- Skills: group them (for example Languages, Frontend, Backend and Data, Delivery); include only skills the facts support; order by relevance to this job.
- Summary: optional, two sentences at most, factual, no adjectives about character.

STYLE
- Plain, specific, past-tense or present-tense action verbs. No em dashes or en dashes anywhere (use commas, colons or the word "to"). No exaggeration ("expert", "world-class", "passionate", "spearheaded", "revolutionized"). No first person.
- ATS-friendly: standard section names, no tables of skills bars, no graphics, no symbols as bullets inside the text.
${"\n"}If QA FEEDBACK is supplied, this is a revision: fix every finding it lists and change nothing else. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const resumeArchitect: AgentDefinition<ResumeInput, ResumeContent> = {
  key: "resume_architect",
  group: "documents",
  displayName: "Resume Architect",
  description: "Tailors a one-page, ATS-readable Harvard-style resume per job from verified facts only; every claim cites its fact keys.",
  phase: 2,
  taskKind: "resume_generation",
  model: "opus",
  fallbackModel: null,
  effort: "high",
  tools: [],
  permissions: {
    allowed: ["read verified candidate facts, the master resume and the job brief supplied in the input"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files", "state anything without citing a verified fact"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 900, maxTurns: 3, dailyRunLimit: 8 },
  inputSchema: resumeInputSchema,
  outputSchema: resumeOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `JOB: ${input.job.title} at ${input.job.employer} (${input.job.locationText ?? "location not stated"})`,
      `REQUIRED:\n${asJsonBlock(input.job.required)}\nPREFERRED:\n${asJsonBlock(input.job.preferred)}\nRESPONSIBILITIES:\n${asJsonBlock(input.job.responsibilities)}`,
      `POSTING TEXT:\n${input.job.description}`,
      `ELIGIBILITY AUDIT:\n${asJsonBlock(input.evaluation)}`,
      input.research ? `EMPLOYER BRIEF:\n${asJsonBlock(input.research)}` : "",
      input.masterResume ? `MASTER RESUME (starting point; its wording is not a fact source beyond the facts list):\n${input.masterResume}` : "",
      `ATS RULES:\n${input.atsRules}`,
      `PROHIBITED CLAIMS (never assert):\n${asJsonBlock(input.prohibitedClaims)}`,
      `VERIFIED FACTS (cite by key):\n${asJsonBlock(input.facts)}`,
      input.revisionFeedback.length ? `QA FEEDBACK TO FIX:\n${asJsonBlock(input.revisionFeedback)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  evaluationCriteria: [
    "Every bullet cites at least one existing, confirmed fact key, and says nothing the facts do not.",
    "No prohibited claim, no em dash, no fabricated metric or date.",
    "The top third of the page matches the job's required qualifications.",
    "Fits on one page when rendered.",
  ],
};
