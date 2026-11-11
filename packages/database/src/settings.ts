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
};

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
