import { importedResumeSchema, parsedJobSchema, type JsonResume } from "@khayyat/shared";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db/client";
import { getProvider } from "../llm";
import { importResumePrompt, parseJobPrompt } from "../llm/prompts";
import { getJob } from "./jobService";
import { generateJson } from "./llmJson";
import { getSettings } from "./settingsService";

/**
 * Convert pasted resume text into a JSON Resume draft. Returns the draft only —
 * the caller (and the UI) decide whether to save after human review.
 */
export async function importResumeFromText(rawText: string): Promise<JsonResume> {
  const [llm, settings] = await Promise.all([getProvider(), getSettings()]);
  const { system, prompt } = importResumePrompt(rawText);
  return generateJson({
    llm,
    model: settings.defaultModel,
    system,
    prompt,
    schema: importedResumeSchema,
    temperature: 0,
  });
}

/** Parse a saved job description into structured requirements/skills/keywords. */
export async function parseJobDescription(jobId: string) {
  const job = await getJob(jobId);
  const [llm, settings] = await Promise.all([getProvider(), getSettings()]);
  const { system, prompt } = parseJobPrompt(job.rawText);
  const parsed = await generateJson({
    llm,
    model: settings.defaultModel,
    system,
    prompt,
    schema: parsedJobSchema,
    temperature: 0,
  });
  // Models emit placeholders instead of omitting unknown fields — don't persist those.
  const company = /^(unknown|n\/?a|not specified|none)$/i.test(parsed.company.trim())
    ? ""
    : parsed.company.trim();
  return prisma.jobDescription.update({
    where: { id: job.id },
    data: {
      parsed: { ...parsed, company } as Prisma.InputJsonValue,
      // Fill company from the posting if the user left it blank.
      ...(job.company === null && company ? { company } : {}),
    },
  });
}
