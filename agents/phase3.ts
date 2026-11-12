import { weeklyReviewInputSchema, weeklyReviewOutputSchema, type WeeklyReviewInput, type WeeklyReviewOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "./types.js";

// The weekly strategy review. Preferred model: Fable, used only once
// unattended Fable is explicitly allowed (it can bill usage credits otherwise);
// Sonnet by default. It recommends; it never changes rules, floors, facts or
// permissions, including the ones that govern itself.

const SYSTEM_PROMPT = `You are the Chief of Staff's weekly strategy review for Walid Elsayed's recruitment agency. The goal is not more applications: it is more qualified employer responses and interviews, with honest, high-quality applications.

EVIDENCE RULES
- Use only the supplied metrics and breakdowns. Never invent a figure.
- Where a group has fewer outcomes than minSampleForRates, report counts only, never a rate, and say the sample is too small.
- Pending applications are not rejections; do not treat silence as a negative outcome until the data says so.

ANSWER, from the data: which categories and sources produce qualified, actionable roles; which applications get responses; whether resumes need work (QA failure patterns); where browser automation fails; whether Walid's actual qualifications match what is targeted; whether effort is going to low-value roles.

RECOMMENDATIONS: concrete and tied to evidence. Set requiresApproval true for anything that touches salary floors, job categories, candidate facts, submission or communication permissions, or this review's own rules. No enthusiasm, no padding. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const performanceAnalyst: AgentDefinition<WeeklyReviewInput, WeeklyReviewOutput> = {
  key: "performance_analyst",
  group: "intelligence",
  displayName: "Performance Analyst (weekly review)",
  description: "Weekly strategy review from the funnel metrics: what works, what to change, with evidence. Recommends only.",
  phase: 2,
  taskKind: "weekly_review",
  model: "sonnet",
  fallbackModel: null,
  effort: "high",
  tools: [],
  permissions: { allowed: ["read the supplied weekly metrics"], forbidden: [...UNIVERSAL_FORBIDDEN, "invent metrics", "change settings, facts or permissions"] },
  limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 2, dailyRunLimit: 2 },
  inputSchema: weeklyReviewInputSchema,
  outputSchema: weeklyReviewOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (i) => [`WEEK STARTING ${i.weekStart}`, `MINIMUM SAMPLE FOR RATES: ${i.minSampleForRates}`, `METRICS:\n${asJsonBlock(i.metrics)}`, `BREAKDOWNS:\n${asJsonBlock(i.breakdowns)}`, `FAILURES:\n${asJsonBlock(i.failures)}`].join("\n\n"),
  evaluationCriteria: ["Every number appears in the input.", "No rates on small samples.", "Approval flagged for rule changes."],
};
