import type { SettingsDto, UpdateSettingsInput } from "@khayyat/shared";
import { prisma } from "../db/client";
import { env } from "../env";

// User-tunable settings live in the Setting key-value table; .env supplies defaults.

const SETTING_KEYS = ["ollamaBaseUrl", "defaultModel"] as const;

export async function getSettings(): Promise<SettingsDto> {
  const rows = await prisma.setting.findMany({
    where: { key: { in: [...SETTING_KEYS] } },
  });
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  return {
    ollamaBaseUrl: stored.get("ollamaBaseUrl") ?? env.ollamaBaseUrl,
    defaultModel: stored.get("defaultModel") ?? env.defaultModel,
  };
}

export async function updateSettings(input: UpdateSettingsInput): Promise<SettingsDto> {
  for (const key of SETTING_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    await prisma.setting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
  return getSettings();
}
