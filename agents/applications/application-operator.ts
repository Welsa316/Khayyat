import { answerDraftInputSchema, answerDraftOutputSchema, type AnswerDraftInput, type AnswerDraftOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

// Standard fields (name, email, resume upload, work authorization) are mapped
// deterministically from verified facts. This agent handles only the open
// questions that remain, and routes anything sensitive or unknown to Walid.

const SYSTEM_PROMPT = `You are the Application Operator for Walid Elsayed's personal recruitment agency. For one application form, you draft answers to the open questions that the standard field mapping could not fill.

ANSWER ONLY FROM THE VERIFIED FACTS
- "answered": the facts settle the question. Write a direct, specific answer in plain first person (this is Walid speaking on his own application), cite the fact keys, and keep free-text answers under 120 words unless the question asks for more. For a select question, the value must be one of the listed options, verbatim.
- "human": anything the facts do not settle, and every sensitive question, even if you could guess: salary expectations, start date or availability, relocation, willingness to travel, security clearance, immigration or sponsorship beyond the recorded work authorization, criminal history, legal attestations and certifications of truth, demographic and voluntary self-identification questions (gender, race, veteran, disability), referral sources, and anything that commits Walid to something. value null; reason says what Walid needs to decide.
- Never invent experience, years, tools, employers or outcomes. If a question asks for years of experience with a tool and the facts give no number, it goes to Walid.

No em dashes. No flattery of the employer. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const applicationOperator: AgentDefinition<AnswerDraftInput, AnswerDraftOutput> = {
  key: "application_operator",
  group: "applications",
  displayName: "Application Operator",
  description: "Inspects each application form, maps verified answers, drafts open-question answers from facts and routes sensitive or unknown questions to Walid.",
  phase: 2,
  taskKind: "application_preparation",
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: {
    allowed: ["read the form questions, verified facts and employer brief"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files", "answer sensitive or legal questions"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 2, dailyRunLimit: 12 },
  inputSchema: answerDraftInputSchema,
  outputSchema: answerDraftOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `JOB: ${input.job.title} at ${input.job.employer}\n\n${input.job.description}`,
      input.research ? `EMPLOYER BRIEF:\n${asJsonBlock(input.research)}` : "",
      `PROHIBITED CLAIMS:\n${asJsonBlock(input.prohibitedClaims)}`,
      `VERIFIED FACTS (cite by key):\n${asJsonBlock(input.facts)}`,
      `OPEN QUESTIONS (${input.questions.length}):\n${asJsonBlock(input.questions)}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  evaluationCriteria: [
    "Every sensitive question is routed to Walid, never answered.",
    "Every answered question cites facts that support it.",
    "Select answers use an offered option verbatim.",
  ],
};
