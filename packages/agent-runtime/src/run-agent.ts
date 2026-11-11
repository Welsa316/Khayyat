import { z } from "zod";
import { modelFamily, type ClaimedAgent } from "@ra/shared";
import { runClaude, type ClaudeRunResult, type ClaudeRuntimeOptions } from "./claude-cli.js";
import { toCliJsonSchema } from "./json-schema.js";

/** The parts of an agent definition the runtime needs to execute it. */
export interface RunnableAgent<I, O> {
  key: string;
  systemPrompt: string;
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodType<O>;
  buildUserPrompt(input: I): string;
}

export type AgentRunResult<O> =
  | (Extract<ClaudeRunResult, { ok: true }> & { output: O })
  | Extract<ClaudeRunResult, { ok: false }>;

/**
 * Validate input, run the agent with the database-configured model/limits, then
 * re-validate the structured output with Zod. The CLI's --json-schema already
 * enforces shape; the second check guards against schema drift and is what
 * gates anything being written to the database.
 */
export async function runAgent<I, O>(
  agent: RunnableAgent<I, O>,
  config: ClaimedAgent,
  rawInput: unknown,
  runtime: ClaudeRuntimeOptions,
  signal?: AbortSignal,
): Promise<AgentRunResult<O>> {
  const input = agent.inputSchema.parse(rawInput);
  // Claude Code bills unattended Fable overflow to usage credits without
  // asking. Refuse before any model call unless Walid enabled it.
  const usesFable = [config.model, config.fallbackModel].some((m) => m && modelFamily(m) === "fable");
  if (usesFable && !config.allowFable) {
    const now = new Date().toISOString();
    return {
      ok: false,
      failureKind: "failed",
      message: "Refused: this agent is set to a Fable model, and unattended Fable runs are disabled (they can bill usage credits). Choose another model on the Team page, or enable Fable in Settings.",
      retryAt: null,
      limitScope: null,
      execution: {
        executor: "agent", modelRequested: config.model, modelsUsed: [], authSource: null, sessionId: null, startedAt: now, finishedAt: now,
        durationMs: 0, numTurns: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheCreationTokens: null,
        notionalCostUsd: null, exitCode: null, resultExcerpt: null,
      },
    };
  }
  const result = await runClaude(
    {
      model: config.model,
      fallbackModel: config.fallbackModel,
      effort: config.effort,
      systemPrompt: agent.systemPrompt,
      userPrompt: agent.buildUserPrompt(input),
      jsonSchema: toCliJsonSchema(agent.outputSchema),
      tools: config.tools,
      maxTurns: config.maxTurns,
      timeoutMs: config.timeoutSeconds * 1000,
      signal,
    },
    runtime,
  );
  if (!result.ok) return result;

  const parsed = agent.outputSchema.safeParse(result.structuredOutput);
  if (!parsed.success) {
    return {
      ok: false,
      failureKind: "invalid_output",
      message: `Structured output failed validation: ${parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
      retryAt: null,
      limitScope: null,
      execution: result.execution,
    };
  }
  return { ...result, output: parsed.data };
}
