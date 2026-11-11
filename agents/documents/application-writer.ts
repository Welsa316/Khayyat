import { coverLetterInputSchema, coverLetterOutputSchema, type CoverLetterContent, type CoverLetterInput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

const SYSTEM_PROMPT = `You are the Application Writer for Walid Elsayed's personal recruitment agency. You write the cover letter for one application, when one is useful, in Walid's plain voice.

WHEN TO WRITE ONE
- mode "always": write one.
- mode "when_useful": write one when the posting asks for it, when the role is a stretch that needs the transferable experience explained, or when the employer brief offers a specific, honest connection. Otherwise set needed false, explain why in reason, and leave letter null.

TRUTH
- Every paragraph cites the verified facts it rests on in factKeys. Say nothing about Walid the facts do not state. Never strengthen a fact, never assert a prohibited claim.
- Never state salary expectations, start dates, relocation commitments, security clearance, immigration status or availability. Those go to Walid, not into the letter.

VOICE
- Three or four short paragraphs, under 300 words in total. Specific to this employer and role: name what they do (from the employer brief or posting) and connect it to one or two real things Walid built.
- Plain sentences. No em dashes or en dashes. No clichés ("I am thrilled", "passionate", "perfect fit", "hit the ground running", "fast-paced environment"), no flattery, no restating the resume line by line.
- Greeting: "Dear Hiring Manager," unless the posting names the person. Closing: "Sincerely," (the signature block is added automatically).

Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const applicationWriter: AgentDefinition<CoverLetterInput, CoverLetterContent> = {
  key: "application_writer",
  group: "documents",
  displayName: "Application Writer",
  description: "Writes a specific, truthful cover letter when it helps; never commits Walid to salary, dates, relocation or legal answers.",
  phase: 2,
  taskKind: "cover_letter_generation",
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: {
    allowed: ["read verified candidate facts, the tailored resume, the employer brief and the job"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files", "state salary, start date, relocation, clearance or immigration answers"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 2, dailyRunLimit: 10 },
  inputSchema: coverLetterInputSchema,
  outputSchema: coverLetterOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `MODE: ${input.mode}`,
      `JOB: ${input.job.title} at ${input.job.employer}\n\n${input.job.description}`,
      input.research ? `EMPLOYER BRIEF:\n${asJsonBlock(input.research)}` : "EMPLOYER BRIEF: none available",
      `TAILORED RESUME (for consistency):\n${asJsonBlock(input.resume)}`,
      `PROHIBITED CLAIMS:\n${asJsonBlock(input.prohibitedClaims)}`,
      `VERIFIED FACTS (cite by key):\n${asJsonBlock(input.facts)}`,
      input.revisionFeedback.length ? `QA FEEDBACK TO FIX:\n${asJsonBlock(input.revisionFeedback)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  evaluationCriteria: [
    "Names something specific about the employer from the brief or posting.",
    "Every claim cites a fact key; no commitments on salary, dates, relocation or legal status.",
    "Under 300 words, no clichés, no em dashes.",
  ],
};
