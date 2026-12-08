import type { Queryable } from "./pool.js";

export interface SystemSettings {
  global_max_concurrency: number;
  max_triage_jobs_per_run: number;
  triage_batch_size: number;
  max_evaluations_per_run: number;
  evaluation_batch_size: number;
  sources_per_fetch_task: number;
  freshness_days: number;
  lease_seconds: number;
  worker_offline_after_seconds: number;
  workflow_stall_hours: number;
  max_new_applications_per_day: number;
  max_active_applications: number;
  max_document_revisions: number;
  score_priority_threshold: number;
  score_secondary_threshold: number;
  score_weight_hard_qualifications: number;
  score_weight_skill_alignment: number;
  score_weight_location: number;
  score_weight_compensation: number;
  score_weight_opportunity_quality: number;
  research_cache_days: number;
  status_inquiry_after_days: number;
  max_follow_ups_per_application: number;
  max_lease_expiries: number;
  max_deferrals: number;
  min_sample_for_rates: number;
}

export const SETTING_BOUNDS: Record<keyof SystemSettings, [number, number]> = {
  global_max_concurrency: [1, 8],
  max_triage_jobs_per_run: [0, 200],
  triage_batch_size: [1, 20],
  max_evaluations_per_run: [0, 60],
  evaluation_batch_size: [1, 5],
  sources_per_fetch_task: [1, 50],
  freshness_days: [1, 120],
  lease_seconds: [60, 900],
  worker_offline_after_seconds: [30, 3600],
  workflow_stall_hours: [1, 72],
  max_new_applications_per_day: [0, 20],
  max_active_applications: [1, 50],
  max_document_revisions: [0, 3],
  score_priority_threshold: [50, 100],
  score_secondary_threshold: [30, 100],
  score_weight_hard_qualifications: [0, 100],
  score_weight_skill_alignment: [0, 100],
  score_weight_location: [0, 100],
  score_weight_compensation: [0, 100],
  score_weight_opportunity_quality: [0, 100],
  research_cache_days: [1, 180],
  status_inquiry_after_days: [3, 60],
  max_follow_ups_per_application: [0, 5],
  max_lease_expiries: [2, 20],
  max_deferrals: [2, 50],
  min_sample_for_rates: [3, 100],
};

export const SCORE_WEIGHT_KEYS = [
  "score_weight_hard_qualifications",
  "score_weight_skill_alignment",
  "score_weight_location",
  "score_weight_compensation",
  "score_weight_opportunity_quality",
] as const satisfies readonly (keyof SystemSettings)[];

/** Non-numeric settings, each with its allowed values. */
export interface SystemFlags {
  browser_prep_requires_approval: boolean;
  allow_fable_unattended: boolean;
  cover_letter_mode: "always" | "when_useful" | "never";
  /** A shadow · B supervised · C allowlisted · D routine. Changed only by Walid. */
  rollout_stage: "A" | "B" | "C" | "D";
  follow_up_mode: "draft_only" | "approval_required" | "preauthorized";
  /** Accept remote MCP connections from external agents. Changed only by Walid. */
  mcp_enabled: boolean;
}

export const FLAG_DEFAULTS: SystemFlags = {
  browser_prep_requires_approval: true,
  allow_fable_unattended: false,
  cover_letter_mode: "when_useful",
  rollout_stage: "A",
  follow_up_mode: "approval_required",
  mcp_enabled: false,
};

export function isValidFlag<K extends keyof SystemFlags>(key: K, value: unknown): value is SystemFlags[K] {
  if (key === "cover_letter_mode") return value === "always" || value === "when_useful" || value === "never";
  if (key === "rollout_stage") return value === "A" || value === "B" || value === "C" || value === "D";
  if (key === "follow_up_mode") return value === "draft_only" || value === "approval_required" || value === "preauthorized";
  return typeof value === "boolean";
}

export async function getSettings(db: Queryable): Promise<SystemSettings> {
  const { rows } = await db.query<{ key: string; value: unknown }>("SELECT key, value FROM system_settings");
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const settings = {} as SystemSettings;
  for (const key of Object.keys(SETTING_BOUNDS) as (keyof SystemSettings)[]) {
    const value = map.get(key);
    if (typeof value !== "number") throw new Error(`system setting ${key} is missing or not a number`);
    settings[key] = value;
  }
  return settings;
}

/** Flags fall back to their safe defaults when absent or malformed. */
export async function getFlags(db: Queryable): Promise<SystemFlags> {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    "SELECT key, value FROM system_settings WHERE key = ANY($1::text[])",
    [Object.keys(FLAG_DEFAULTS)],
  );
  const flags: SystemFlags = { ...FLAG_DEFAULTS };
  for (const row of rows) {
    const key = row.key as keyof SystemFlags;
    if (isValidFlag(key, row.value)) (flags as unknown as Record<string, unknown>)[key] = row.value;
  }
  return flags;
}
