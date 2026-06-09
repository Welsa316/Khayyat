import type { ZodTypeAny, z } from "zod";
import type { LLMProvider, GenerateOptions } from "../llm/provider";
import { HttpError } from "../middleware/error";
import { parseLlmJson } from "./jsonExtract";

interface GenerateJsonOptions<S extends ZodTypeAny> {
  llm: LLMProvider;
  model: string;
  system: string;
  prompt: string;
  schema: S;
  temperature?: number;
  onChunk?: GenerateOptions["onChunk"];
  /** Called when the first attempt failed validation and a retry begins. */
  onRetry?: () => void;
  signal?: AbortSignal;
}

/**
 * Run a JSON-mode generation and validate the result against a Zod schema.
 * On invalid output: retry once with corrective feedback, then fail cleanly.
 */
export async function generateJson<S extends ZodTypeAny>(
  opts: GenerateJsonOptions<S>,
): Promise<z.infer<S>> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) opts.onRetry?.();
    const prompt =
      attempt === 0
        ? opts.prompt
        : `${opts.prompt}\n\nYour previous reply was not valid for the required JSON shape (${describeError(lastError)}). Return only corrected, valid JSON.`;

    const raw = await opts.llm.generate({
      model: opts.model,
      system: opts.system,
      prompt,
      format: "json",
      temperature: opts.temperature ?? 0.2,
      onChunk: opts.onChunk,
      signal: opts.signal,
    });

    try {
      return opts.schema.parse(parseLlmJson(raw));
    } catch (err) {
      lastError = err;
      console.error(
        `[llmJson] attempt ${attempt + 1} failed validation: ${describeError(err)}\n` +
          `[llmJson] raw output (truncated): ${raw.slice(0, 500)}`,
      );
    }
  }

  throw new HttpError(
    502,
    "The model returned invalid JSON twice. Try again, or switch to a stronger model in Settings.",
  );
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 200);
  return "invalid JSON";
}
