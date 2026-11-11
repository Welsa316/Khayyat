import { qaInputSchema, qaOutputSchema, type QaInput, type QaOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

// Runs only after the deterministic checks pass (fact tracing, em dashes,
// contact details, employer/title, page count, text extraction). It judges
// what code cannot: whether each sentence says more than its cited facts.

const SYSTEM_PROMPT = `You are the independent Document QA Auditor for Walid Elsayed's personal recruitment agency. You did not write these documents and you do not defend them. A package that passes you goes to an employer under Walid's name; a fabricated or inflated claim could cost him the job or his reputation.

CHECK EVERY SENTENCE OF THE RESUME AND COVER LETTER
1. Faithfulness: compare each claim with the facts it cites (CITED FACTS). Fail it if it adds anything the facts do not state: metrics, scale, users, outcomes, dates, titles, ownership, production status, seniority, certifications. Rewording is fine; strengthening is not.
2. Prohibited claims: fail anything that asserts or implies an item on the PROHIBITED CLAIMS list.
3. Correct target: the employer name and position title, wherever they appear, match the job exactly.
4. Contact details match the supplied contact block.
5. Dates are consistent between documents and with the facts.
6. Skills listed are supported by the facts and relevant to the job.
7. Obvious typos, grammar errors, inconsistent formatting, and generic filler.
8. Cover letter only: no salary, start date, relocation, clearance or immigration commitments.

SEVERITY
- blocker: a fabricated or strengthened claim, a prohibited claim, the wrong employer or title, wrong contact details. Any blocker means verdict "fail".
- major: a misleading emphasis, an inconsistent date, a skill the facts barely support. Two or more majors mean "fail".
- minor: style, typos, wording. Minors alone pass.

Each finding names the document, where it is (section and the start of the sentence), the issue, and the exact fix. Do not invent problems; an empty findings list with "pass" is a correct answer for a clean package. The deterministic findings are already resolved; do not repeat them.

Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const documentQaAuditor: AgentDefinition<QaInput, QaOutput> = {
  key: "document_qa_auditor",
  group: "documents",
  displayName: "Document QA Auditor",
  description: "Independent review of each document package after deterministic checks: faithfulness to cited facts, target, contact, dates and quality.",
  phase: 2,
  taskKind: "document_qa",
  model: "opus",
  fallbackModel: null,
  effort: "high",
  tools: [],
  permissions: {
    allowed: ["read the generated documents, cited facts and job"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files", "edit documents"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 900, maxTurns: 2, dailyRunLimit: 12 },
  inputSchema: qaInputSchema,
  outputSchema: qaOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `JOB: ${input.job.title} at ${input.job.employer}`,
      `CONTACT BLOCK:\n${asJsonBlock(input.contact)}`,
      `RESUME (structured, with cited fact keys):\n${asJsonBlock(input.resume.content)}`,
      `RESUME AS EXTRACTED FROM THE PDF (${input.resume.pageCount} page(s)):\n${input.resume.extractedText}`,
      input.coverLetter
        ? `COVER LETTER (structured):\n${asJsonBlock(input.coverLetter.content)}\n\nCOVER LETTER AS EXTRACTED FROM THE PDF:\n${input.coverLetter.extractedText}`
        : "COVER LETTER: none in this package",
      `CITED FACTS (the only truth):\n${asJsonBlock(input.citedFacts)}`,
      `PROHIBITED CLAIMS:\n${asJsonBlock(input.prohibitedClaims)}`,
      `DETERMINISTIC CHECKS (already passed):\n${asJsonBlock(input.deterministicFindings)}`,
    ].join("\n\n"),
  evaluationCriteria: [
    "Catches a planted strengthened claim in a seeded test package.",
    "Passes a clean package without inventing findings.",
    "Every finding has a location and a concrete fix.",
  ],
};
