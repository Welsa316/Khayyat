import type { TaskKind } from "@ra/shared";
import type { z } from "zod";

export type AgentGroup = "orchestrator" | "recruiters" | "screening" | "documents" | "applications" | "communications" | "intelligence";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * A specialist agent. Definitions are the reviewed defaults; the live,
 * dashboard-editable configuration (model, enabled, limits) is the
 * agent_configs row seeded from them.
 */
export interface AgentDefinition<I = unknown, O = unknown> {
  key: string;
  group: AgentGroup;
  displayName: string;
  description: string;
  /** 1 = executes in Phase 1; 2 = designed and configured, enabled in Phase 2. */
  phase: 1 | 2;
  /** Queue task kind this agent executes, or null until its phase ships. */
  taskKind: TaskKind | null;
  model: string;
  fallbackModel: string | null;
  /** Model used to re-run a low-confidence decision (bounded: once per job). */
  escalationModel?: string | null;
  effort: Effort | null;
  /** Built-in Claude Code tools the agent may use. [] = pure reasoning. */
  tools: string[];
  permissions: { allowed: string[]; forbidden: string[] };
  limits: { maxConcurrency: number; timeoutSeconds: number; maxTurns: number; dailyRunLimit: number };
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodType<O>;
  systemPrompt: string;
  buildUserPrompt(input: I): string;
  /** How a human (or a later eval harness) judges this agent's output. */
  evaluationCriteria: string[];
}

/** Every agent: these are never permitted, in any phase. */
export const UNIVERSAL_FORBIDDEN = [
  "submit applications",
  "send messages, emails or meeting responses",
  "log in, create accounts or enter credentials",
  "solve CAPTCHAs or bypass bot detection",
  "invent, inflate or strengthen candidate facts",
];

export function asJsonBlock(value: unknown): string {
  return "```json\n" + JSON.stringify(value, null, 2) + "\n```";
}
