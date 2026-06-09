import { getSettings } from "../services/settingsService";
import { OllamaProvider } from "./ollama";
import type { LLMProvider } from "./provider";

/** Build a provider against the currently configured base URL. */
export async function getProvider(): Promise<LLMProvider> {
  const settings = await getSettings();
  return new OllamaProvider(settings.ollamaBaseUrl);
}

export type { GenerateOptions, LLMProvider } from "./provider";
