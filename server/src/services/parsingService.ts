import { importedResumeSchema, type JsonResume } from "@khayyat/shared";
import { getProvider } from "../llm";
import { importResumePrompt } from "../llm/prompts";
import { getSettings } from "./settingsService";
import { generateJson } from "./llmJson";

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
