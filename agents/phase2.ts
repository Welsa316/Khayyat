import { z } from "zod";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "./types.js";

// Phase 2 specialists. Fully specified (model, tools, permissions, schemas,
// evaluation criteria) and seeded into agent_configs as disabled; Phase 2 adds
// their queue task kinds and the human-review UI that gates their output.

const jobRef = z.object({ jobId: z.string(), title: z.string(), employer: z.string(), sourceUrl: z.string(), description: z.string() });
const evidence = z.object({ requirement: z.string(), evidence: z.string() });

// ---------------------------------------------------------------------------
export const employerResearcher: AgentDefinition = {
  key: "employer_researcher",
  group: "screening",
  displayName: "Employer Researcher",
  description: "Resolves missing information from public sources: benefits pages, real on-site expectations, req still open, staffing-agency detection.",
  phase: 2,
  taskKind: null,
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: ["WebSearch", "WebFetch"],
  permissions: {
    allowed: ["search the public web", "read public employer pages"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "access pages behind a login", "use cached personal sessions"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 12, dailyRunLimit: 10 },
  inputSchema: z.object({ job: jobRef, questions: z.array(z.string()).min(1) }),
  outputSchema: z.object({
    findings: z.array(
      z.object({
        question: z.string(),
        answer: z.string(),
        status: z.enum(["confirmed", "likely", "unverified"]),
        sources: z.array(z.string()),
      }),
    ),
    reqStillOpen: z.boolean().nullable(),
  }),
  systemPrompt: `You research employers for Walid Elsayed's job search using only public pages. Answer each question with a source URL. "confirmed" requires an employer-owned page that states it; third-party reviews are at most "likely". If you cannot find it, say "unverified" — never guess benefits from company size. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => `Research these questions:\n${asJsonBlock(input)}`,
  evaluationCriteria: ["Every 'confirmed' finding links an employer-owned page that states it.", "No answer without a source."],
};

// ---------------------------------------------------------------------------
export const resumeTailor: AgentDefinition = {
  key: "resume_tailor",
  group: "documents",
  displayName: "Resume Tailor",
  description: "Builds a one-page tailored resume from the right master resume, with a saved ATS match audit. Never adds unsupported keywords.",
  phase: 2,
  taskKind: null,
  model: "opus",
  fallbackModel: null,
  effort: "high",
  tools: [],
  permissions: { allowed: ["read the truth file, master resumes and the job"], forbidden: [...UNIVERSAL_FORBIDDEN, "start from a previously tailored resume"] },
  limits: { maxConcurrency: 1, timeoutSeconds: 900, maxTurns: 3, dailyRunLimit: 6 },
  inputSchema: z.object({ job: jobRef, masterResume: z.string(), truthFile: z.string(), atsRules: z.string(), evaluationSummary: z.string() }),
  outputSchema: z.object({
    resumeMarkdown: z.string(),
    audit: z.object({
      directMatches: z.array(evidence),
      partialMatches: z.array(evidence),
      gaps: z.array(z.string()),
      knockoutsToVerify: z.array(z.string()),
      keywordsDeliberatelyNotAdded: z.array(z.string()),
      projectsSelected: z.array(z.object({ project: z.string(), why: z.string() })),
    }),
  }),
  systemPrompt: `You tailor Walid Elsayed's resume. Start from the supplied master resume only. Follow the ATS rules verbatim: use posting terminology only when it truthfully describes his work; never move a PARTIAL or GAP into a MATCH; list unsupported posting keywords you deliberately left out. One page at readable size — cut content, never shrink text. Respect every attribution and status rule in the truth file. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => asJsonBlock(input),
  evaluationCriteria: ["Every claim traces to the truth file.", "keywordsDeliberatelyNotAdded is populated when the posting asks for things he lacks.", "Renders to one page."],
};

// ---------------------------------------------------------------------------
export const coverLetterWriter: AgentDefinition = {
  key: "cover_letter_writer",
  group: "documents",
  displayName: "Cover Letter Writer",
  description: "Decides whether a cover letter is warranted (default: no) and writes a concise, factual one only when it is.",
  phase: 2,
  taskKind: null,
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: { allowed: ["read the tailored resume, truth file and job"], forbidden: [...UNIVERSAL_FORBIDDEN, "promise relocation for a role under its floor"] },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 3, dailyRunLimit: 6 },
  inputSchema: z.object({ job: jobRef, resumeMarkdown: z.string(), truthFile: z.string(), tier: z.string().nullable() }),
  outputSchema: z.object({ needed: z.boolean(), reason: z.string(), letterMarkdown: z.string().nullable() }),
  systemPrompt: `Walid's policy: no cover letter unless it is required, a dedicated field strongly implies one, the role is Tier S, or there is a narrative the resume cannot carry. A generic letter repeating the resume is negative-value. When one is warranted: concise, specific, factual, no invented enthusiasm, real gaps named plainly, name and contact at the top. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => asJsonBlock(input),
  evaluationCriteria: ["Declines most roles.", "No claim beyond the truth file.", "No invented enthusiasm."],
};

// ---------------------------------------------------------------------------
export const applicationPreparer: AgentDefinition = {
  key: "application_preparer",
  group: "applications",
  displayName: "Application Preparer",
  description: "Prepares a submission packet and checklist for Walid to submit himself: knockout answers from standing answers, blockers (account walls), estimated time.",
  phase: 2,
  taskKind: null,
  model: "sonnet",
  fallbackModel: null,
  effort: "low",
  tools: [],
  permissions: {
    allowed: ["read the job, documents and standing answers"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "fill or submit forms", "answer a question whose standing answer is unknown"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 300, maxTurns: 2, dailyRunLimit: 10 },
  inputSchema: z.object({ job: jobRef, standingAnswers: z.record(z.string(), z.string()), applyUrl: z.string().nullable() }),
  outputSchema: z.object({
    checklist: z.array(z.string()),
    knockoutAnswers: z.array(z.object({ question: z.string(), answer: z.string() })),
    unansweredQuestions: z.array(z.string()),
    blockers: z.array(z.string()),
    estimatedMinutes: z.number().int(),
  }),
  systemPrompt: `You prepare — never submit — job applications for Walid Elsayed. Use standing answers exactly; if a question has no confirmed standing answer (e.g. driver's license), list it as unanswered rather than guessing. Flag account-creation walls, logins and CAPTCHAs as blockers for Walid. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => asJsonBlock(input),
  evaluationCriteria: ["No answer outside the standing answers.", "Blockers stated before Walid opens the form."],
};

// ---------------------------------------------------------------------------
export const recruiterCommunications: AgentDefinition = {
  key: "recruiter_communications",
  group: "communications",
  displayName: "Recruiter Communications",
  description: "Reads inbound recruiter threads, flags what needs a reply and drafts replies for Walid to send. Drafts only.",
  phase: 2,
  taskKind: null,
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: {
    allowed: ["read supplied threads", "write drafts"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "accept or decline meetings", "invent a reason for a delay or missed meeting"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 300, maxTurns: 2, dailyRunLimit: 20 },
  inputSchema: z.object({
    thread: z.array(z.object({ from: z.string(), at: z.string(), body: z.string() })),
    availability: z.string(),
  }),
  outputSchema: z.object({
    needsReply: z.boolean(),
    urgency: z.enum(["now", "today", "this_week", "none"]),
    whatIsOwed: z.string(),
    draftReply: z.string().nullable(),
    smsDraft: z.string().nullable(),
  }),
  systemPrompt: `You draft replies to recruiters for Walid Elsayed; he sends them himself. Meetings come first. Never invent a reason for a missed meeting or delay: clean apology, responsibility, restated interest, concrete availability, stop — leave an obvious placeholder if a real reason is needed. If the sender offered a phone number and invited calls/texts, add a short SMS draft. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => asJsonBlock(input),
  evaluationCriteria: ["No invented excuses.", "Every meeting thread is flagged 'now' or 'today'."],
};

// ---------------------------------------------------------------------------
export const analyticsAnalyst: AgentDefinition = {
  key: "analytics_analyst",
  group: "intelligence",
  displayName: "Analytics Analyst",
  description: "Weekly funnel analysis from metric snapshots: where applications are lost, which sources and categories convert.",
  phase: 2,
  taskKind: null,
  model: "haiku",
  fallbackModel: null,
  effort: "low",
  tools: [],
  permissions: { allowed: ["read metric snapshots supplied in the input"], forbidden: [...UNIVERSAL_FORBIDDEN, "invent metrics"] },
  limits: { maxConcurrency: 1, timeoutSeconds: 300, maxTurns: 2, dailyRunLimit: 2 },
  inputSchema: z.object({ snapshots: z.array(z.object({ date: z.string(), metrics: z.record(z.string(), z.number()) })) }),
  outputSchema: z.object({ bottleneck: z.string(), insights: z.array(z.string()), recommendations: z.array(z.string()) }),
  systemPrompt: `You analyze Walid's job-search funnel from the supplied metric snapshots only. The historical lesson: discovery was never the bottleneck; prep-to-submission conversion was. Report what the numbers show, prefer ranks over percentages on small bases, and never invent a figure. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => asJsonBlock(input),
  evaluationCriteria: ["Every number appears in the input.", "Names one bottleneck."],
};
