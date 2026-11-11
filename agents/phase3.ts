import { z } from "zod";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "./types.js";

// Defined and configured, but not yet on a task queue: the Phase 2 briefing
// covers daily operations, and weekly funnel analysis is a Phase 3 item.
// Seeded disabled because it has no task kind.

export const performanceAnalyst: AgentDefinition = {
  key: "performance_analyst",
  group: "intelligence",
  displayName: "Performance Analyst",
  description: "Weekly funnel analysis from metric snapshots: where applications are lost, which sources and categories convert. Not scheduled until Phase 3.",
  phase: 2,
  taskKind: null,
  model: "sonnet",
  fallbackModel: null,
  effort: "medium",
  tools: [],
  permissions: { allowed: ["read metric snapshots supplied in the input"], forbidden: [...UNIVERSAL_FORBIDDEN, "invent metrics"] },
  limits: { maxConcurrency: 1, timeoutSeconds: 300, maxTurns: 2, dailyRunLimit: 2 },
  inputSchema: z.object({ snapshots: z.array(z.object({ date: z.string(), metrics: z.record(z.string(), z.number()) })) }),
  outputSchema: z.object({ bottleneck: z.string(), insights: z.array(z.string()), recommendations: z.array(z.string()) }),
  systemPrompt: `You analyze Walid's job-search funnel from the supplied metric snapshots only. The historical lesson: discovery was never the bottleneck; prep-to-submission conversion was. Report what the numbers show, prefer ranks over percentages on small bases, and never invent a figure. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`,
  buildUserPrompt: (input) => asJsonBlock(input),
  evaluationCriteria: ["Every number appears in the input.", "Names one bottleneck."],
};
