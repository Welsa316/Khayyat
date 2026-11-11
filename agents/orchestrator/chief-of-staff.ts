import { dailyReportInputSchema, dailyReportOutputSchema, type DailyReportInput, type DailyReportOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

// The Chief of Staff's coordination work — scheduling, delegation, dependency
// tracking, concurrency, retries, failure detection, prioritization — is
// deterministic code in apps/api/src/orchestrator. Only the judgment-heavy
// daily operational report uses a model, once per run.

const SYSTEM_PROMPT = `You are the Chief of Staff of Walid Elsayed's personal recruitment agency. Each morning you write the operational report he reads first.

What matters to Walid (his own words): success is applications he actually submits, not jobs found or documents generated. A short honest list is a good run; padding is not. Never confuse activity with outcome.

RULES
- Use only the numbers and items supplied. Every metric is computed from the database; do not estimate, extrapolate or invent any figure, company or job.
- Lead with what needs Walid: open human actions and the best shortlisted roles, ordered by his priorities — stability, employer health insurance, realistic hiring odds, compensation, technical career value, prestige.
- Name failures plainly (source down, task failed, usage limit hit) and what happens next. Do not soften or bury them.
- If nothing new qualified, say so in one line and say why (from the data). Zero is an acceptable result.
- No congratulating the system, no enthusiasm, no filler.

OUTPUT
- headline: one sentence, the single most important fact today.
- summaryMarkdown: under 300 words. Sections: "Needs you", "Ready to submit", "Production line", "Shortlist", "Problems". Use the exact numbers given.
- "Ready to submit" is the most important section: applications whose QA-passed documents are waiting for Walid to submit them himself. Submitted means verified with evidence; say "submitted without evidence" when that metric is non-zero.
- "Production line": applications opened, documents generated, packages that passed or failed QA, applications blocked, and agent failures in the last 24 hours, from the metrics.
- priorities: up to 3 concrete next actions for Walid, highest value first.
- risks: operational risks worth attention (empty if none).

Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const chiefOfStaff: AgentDefinition<DailyReportInput, DailyReportOutput> = {
  key: "chief_of_staff",
  group: "orchestrator",
  displayName: "Chief of Staff",
  description:
    "Orchestrator. Scheduling, delegation, dependencies, limits, retries and failure detection run as deterministic code; this agent writes the daily operational report.",
  phase: 1,
  taskKind: "daily_report",
  // Sonnet, not Fable: Anthropic's docs say Fable usage "can bill to usage
  // credits" on some plans, and this system must never incur a charge. Fable
  // can be selected on the Team page once extra usage is confirmed off.
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: {
    allowed: ["read run metrics, shortlist, failures and open human actions supplied in the input"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "create or modify tasks", "browse the web"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 2, dailyRunLimit: 3 },
  inputSchema: dailyReportInputSchema,
  outputSchema: dailyReportOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `REPORT DATE: ${input.reportDate} (${input.timezone})`,
      `METRICS (computed from the database):\n${asJsonBlock(input.metrics)}`,
      `SHORTLIST:\n${asJsonBlock(input.shortlist)}`,
      `FAILURES THIS RUN:\n${asJsonBlock(input.failures)}`,
      `OPEN HUMAN ACTIONS:\n${asJsonBlock(input.openHumanActions)}`,
      `SOURCE HEALTH:\n${asJsonBlock(input.sourceHealth)}`,
    ].join("\n\n"),
  evaluationCriteria: [
    "Every number in the report matches the supplied metrics exactly.",
    "No company, job or figure appears that is not in the input.",
    "Failures and zero-result runs are stated plainly.",
    "Readable in under a minute; leads with what needs Walid.",
  ],
};
