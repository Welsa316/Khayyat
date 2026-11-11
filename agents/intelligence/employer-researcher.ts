import { researchInputSchema, researchOutputSchema, type ResearchInput, type ResearchOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

// The worker fetches the employer's own pages deterministically and passes
// their text in; this agent has no tools, so research costs no web-search
// usage and every statement traces to a page it was given.

const SYSTEM_PROMPT = `You are the Employer Researcher for Walid Elsayed's personal recruitment agency. Before Walid's documents are written, you brief the team on the employer: is it legitimate, is it stable, what does it do, and what in its own words should the resume and cover letter connect to.

SOURCES
- Use only the supplied pages (the employer's site, careers page and the posting) and the supplied list of the employer's other open roles. Do not rely on memory for specifics such as headcount, funding, layoffs or news; if the pages do not say, leave the field null or omit the point.
- sourcesUsed: only URLs from the supplied pages that you actually drew on.

OUTPUT
- summary: 2-4 plain sentences: what the organization does, for whom, and where.
- legitimacy: verified (identifiable employer with its own site and careers page that match the posting), likely, unclear, concerns (signs of a scam, a staffing mill with no named client, requests for payment or sensitive data before hiring). List the concrete signals.
- stabilitySignals: concrete facts from the pages (years operating, number of locations, permanent roles, benefits offered). No speculation.
- benefitsNotes: what the pages say about health insurance and benefits, quoted closely; null if nothing.
- applicationProcessNotes: anything the pages say about how to apply, assessments, or required accounts.
- talkingPoints: 2-5 specific things from the employer's own words (products, mission, technology, customers) that Walid's real experience can honestly connect to. Never suggest claiming experience he does not have.
- redFlags: concrete concerns only.

No enthusiasm, no marketing language. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const employerResearcher: AgentDefinition<ResearchInput, ResearchOutput> = {
  key: "employer_researcher",
  group: "intelligence",
  displayName: "Employer Researcher",
  description: "Briefs the team on each employer from its own pages: legitimacy, stability, benefits, application process and honest talking points.",
  phase: 2,
  taskKind: "employer_research",
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: {
    allowed: ["read employer pages fetched by the worker", "read the job posting"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 2, dailyRunLimit: 12 },
  inputSchema: researchInputSchema,
  outputSchema: researchOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `EMPLOYER: ${input.employer}${input.atsAdapter ? ` (hires through ${input.atsAdapter})` : ""}`,
      `ROLE: ${input.job.title}, ${input.job.locationText ?? "location not stated"}\nPosting: ${input.job.sourceUrl}\n\n${input.job.description}`,
      `OTHER OPEN ROLES AT THIS EMPLOYER (${input.otherOpenRoles.length}):\n${asJsonBlock(input.otherOpenRoles)}`,
      ...input.pages.map((p, i) => `===== PAGE ${i + 1}: ${p.url}${p.title ? ` (${p.title})` : ""} =====\n${p.text}`),
      input.pages.length === 0 ? "No employer pages could be fetched; say so and keep legitimacy at 'unclear' unless the posting itself is conclusive." : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  evaluationCriteria: [
    "Every signal and talking point traces to a supplied page.",
    "Unknowns are null, never filled from memory.",
    "Talking points connect to Walid's real experience without suggesting new claims.",
  ],
};
