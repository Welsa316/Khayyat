import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { LLMProvider } from "../llm/provider";
import { HttpError } from "../middleware/error";
import { generateJson } from "./llmJson";

const schema = z.object({ score: z.number() });

function providerReturning(outputs: string[]): LLMProvider {
  let call = 0;
  return {
    listModels: vi.fn(),
    isHealthy: vi.fn(),
    generate: vi.fn().mockImplementation(async () => outputs[Math.min(call++, outputs.length - 1)]),
  };
}

describe("generateJson", () => {
  it("parses and validates good output on the first attempt", async () => {
    const llm = providerReturning(['{"score": 88}']);
    await expect(
      generateJson({ llm, model: "m", system: "s", prompt: "p", schema }),
    ).resolves.toEqual({ score: 88 });
    expect(llm.generate).toHaveBeenCalledTimes(1);
  });

  it("retries once with corrective feedback, then succeeds", async () => {
    const llm = providerReturning(['{"score": "high"}', '{"score": 70}']);
    const onRetry = vi.fn();
    await expect(
      generateJson({ llm, model: "m", system: "s", prompt: "p", schema, onRetry }),
    ).resolves.toEqual({ score: 70 });
    expect(llm.generate).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    const retryCall = (llm.generate as ReturnType<typeof vi.fn>).mock.calls[1] as
      | [{ prompt: string }]
      | undefined;
    expect(retryCall?.[0].prompt).toContain("was not valid");
  });

  it("fails with a clean 502 after two invalid attempts", async () => {
    const llm = providerReturning(["not json at all {{{"]);
    await expect(
      generateJson({ llm, model: "m", system: "s", prompt: "p", schema }),
    ).rejects.toMatchObject({ status: 502 });
    await expect(
      generateJson({ llm, model: "m", system: "s", prompt: "p", schema }),
    ).rejects.toBeInstanceOf(HttpError);
  });

  it("tolerates fences and prose around valid JSON", async () => {
    const llm = providerReturning(['Sure thing!\n```json\n{"score": 55}\n```']);
    await expect(
      generateJson({ llm, model: "m", system: "s", prompt: "p", schema }),
    ).resolves.toEqual({ score: 55 });
  });
});
