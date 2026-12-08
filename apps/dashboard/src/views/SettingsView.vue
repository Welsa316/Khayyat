<script setup lang="ts">
import type { CandidateDto, FlagsDto, SettingDto } from "@ra/shared/api-types";
import { computed, reactive } from "vue";
import CategoryCompensation from "../components/CategoryCompensation.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import ToggleSwitch from "../components/ToggleSwitch.vue";
import { api } from "../lib/api";
import { humanize } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

interface SettingsResponse { items: SettingDto[]; flags: FlagsDto; flagDescriptions: Record<string, string> }
const settings = useAsync(() => api.get<SettingsResponse>("/settings"));
const candidate = useAsync(() => api.get<CandidateDto>("/candidate"));

const WEIGHTS = ["score_weight_hard_qualifications", "score_weight_skill_alignment", "score_weight_location", "score_weight_compensation", "score_weight_opportunity_quality"];
const THRESHOLDS = ["score_priority_threshold", "score_secondary_threshold"];
const GROUPS = [
  { key: "caps", title: "Pipeline limits", body: "How much the production line takes on at once.", keys: ["max_new_applications_per_day", "max_active_applications", "max_document_revisions", "research_cache_days"] },
  { key: "scoring", title: "Scoring", body: "Weights are points out of 100 and must add up to exactly 100. Roles at or above the priority threshold are prepared first; roles between the two thresholds are secondary.", keys: [...WEIGHTS, ...THRESHOLDS] },
  { key: "discovery", title: "Discovery and triage", body: "How much screening one run can spend.", keys: ["max_triage_jobs_per_run", "triage_batch_size", "max_evaluations_per_run", "evaluation_batch_size", "sources_per_fetch_task", "freshness_days"] },
  { key: "concurrency", title: "Concurrency and reliability", body: "How many tasks run at once and when stalled work is recovered.", keys: ["global_max_concurrency", "lease_seconds", "worker_offline_after_seconds", "workflow_stall_hours"] },
];
const LABELS: Record<string, string> = {
  score_weight_hard_qualifications: "Hard qualifications",
  score_weight_skill_alignment: "Skill alignment",
  score_weight_location: "Location",
  score_weight_compensation: "Compensation",
  score_weight_opportunity_quality: "Opportunity quality",
  score_priority_threshold: "Priority threshold",
  score_secondary_threshold: "Secondary threshold",
};

const byKey = computed(() => new Map((settings.data.value?.items ?? []).map((s) => [s.key, s])));
const groups = computed(() => {
  const known = new Set(GROUPS.flatMap((g) => g.keys));
  const rest = (settings.data.value?.items ?? []).map((s) => s.key).filter((k) => !known.has(k));
  const all = rest.length ? [...GROUPS, { key: "other", title: "Other", body: "", keys: rest }] : GROUPS;
  return all.map((g) => ({ ...g, items: g.keys.map((k) => byKey.value.get(k)).filter((s): s is SettingDto => Boolean(s)) })).filter((g) => g.items.length);
});

const drafts = reactive<Record<string, string | number>>({});
const valueOf = (s: SettingDto) => (drafts[s.key] !== undefined ? drafts[s.key]! : s.value);
const numberOf = (key: string) => {
  const s = byKey.value.get(key);
  if (!s) return 0;
  return Number(valueOf(s));
};
const changedIn = (keys: string[]) => keys.filter((k) => drafts[k] !== undefined && byKey.value.has(k) && Number(drafts[k]) !== byKey.value.get(k)!.value);

const weightSum = computed(() => WEIGHTS.reduce((n, k) => n + (Number.isFinite(numberOf(k)) ? numberOf(k) : 0), 0));

function groupProblem(keys: string[]): string | null {
  for (const k of keys) {
    const s = byKey.value.get(k);
    if (!s || drafts[k] === undefined) continue;
    const raw = String(drafts[k]).trim();
    const v = Number(raw);
    if (raw === "" || !Number.isInteger(v)) return `${LABELS[k] ?? humanize(k)} must be a whole number.`;
    if (v < s.min || v > s.max) return `${LABELS[k] ?? humanize(k)} must be between ${s.min} and ${s.max}.`;
  }
  if (keys.includes(WEIGHTS[0]!)) {
    if (weightSum.value !== 100) return `The weights add up to ${weightSum.value}. They must add up to 100.`;
    if (numberOf("score_secondary_threshold") >= numberOf("score_priority_threshold")) return "The secondary threshold must be below the priority threshold.";
  }
  return null;
}

const save = useAction();
const savingGroup = reactive<{ key: string | null; failed: string | null }>({ key: null, failed: null });
async function saveGroup(keys: string[], groupKey: string) {
  const changed = changedIn(keys);
  if (!changed.length || groupProblem(keys)) return;
  // The server validates the weight sum, so all five travel together.
  const send = changed.some((k) => WEIGHTS.includes(k)) ? [...new Set([...changed, ...WEIGHTS])] : changed;
  savingGroup.key = groupKey;
  savingGroup.failed = null;
  const ok = await save.run(() => api.patch("/settings", Object.fromEntries(send.map((k) => [k, numberOf(k)]))));
  savingGroup.key = null;
  if (ok === undefined) savingGroup.failed = groupKey;
  else {
    for (const k of keys) delete drafts[k];
    await settings.reload(true);
  }
}
function resetGroup(keys: string[]) {
  for (const k of keys) delete drafts[k];
}

const flagAction = useAction();
async function setFlag<K extends keyof FlagsDto>(key: K, value: FlagsDto[K]) {
  const ok = await flagAction.run(() => api.patch("/settings", { [key]: value }));
  if (ok !== undefined) await settings.reload(true);
}
const COVER_LETTER = [
  ["always", "Always write one"],
  ["when_useful", "Only when it helps"],
  ["never", "Never"],
] as const;
</script>

<template>
  <PageHeader title="Settings" subtitle="Limits, scoring and the switches that decide what runs without you. Every change is recorded in the audit log and applies to the next task." />
  <ErrorBanner :message="settings.error.value" @retry="settings.reload()" />
  <SkeletonRows v-if="settings.loading.value && !settings.data.value" :rows="6" />

  <template v-else-if="settings.data.value">
    <section class="card p-5" aria-labelledby="flags-h">
      <h2 id="flags-h" class="text-[15px] font-semibold">Unattended work</h2>
      <ErrorBanner :message="flagAction.error.value" class="mt-3" />
      <div class="mt-3 divide-y divide-line">
        <div class="flex items-start justify-between gap-4 py-3">
          <div class="min-w-0">
            <p class="text-[13.5px] font-medium" id="flag-browser">Browser preparation needs my approval</p>
            <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{{ settings.data.value.flagDescriptions.browser_prep_requires_approval ?? "When on, the worker waits for your approval before opening an employer form in a browser. It never clicks Submit either way." }}</p>
          </div>
          <ToggleSwitch :model-value="settings.data.value.flags.browser_prep_requires_approval" label="Browser preparation needs my approval" :disabled="flagAction.pending.value" @update:model-value="setFlag('browser_prep_requires_approval', $event)" />
        </div>
        <div class="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_220px] sm:items-start sm:gap-4">
          <div class="min-w-0">
            <label for="cover-mode" class="text-[13.5px] font-medium">Cover letters</label>
            <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{{ settings.data.value.flagDescriptions.cover_letter_mode ?? "Whether the writer produces a cover letter with each resume." }}</p>
          </div>
          <select id="cover-mode" class="field w-full" :value="settings.data.value.flags.cover_letter_mode" :disabled="flagAction.pending.value" @change="setFlag('cover_letter_mode', ($event.target as HTMLSelectElement).value as FlagsDto['cover_letter_mode'])">
            <option v-for="[v, l] in COVER_LETTER" :key="v" :value="v">{{ l }}</option>
          </select>
        </div>
        <div class="py-3">
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <p class="text-[13.5px] font-medium">Allow Fable to run unattended</p>
              <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{{ settings.data.value.flagDescriptions.allow_fable_unattended ?? "When off, scheduled tasks never run on Fable." }}</p>
            </div>
            <ToggleSwitch :model-value="settings.data.value.flags.allow_fable_unattended" label="Allow Fable to run unattended" :disabled="flagAction.pending.value" @update:model-value="setFlag('allow_fable_unattended', $event)" />
          </div>
          <p class="mt-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[12.5px] leading-relaxed text-warn" role="note">
            Claude Code bills unattended Fable overflow to usage credits without asking.
            <template v-if="settings.data.value.flags.allow_fable_unattended"> This is on now.</template>
          </p>
        </div>
        <div class="flex items-start justify-between gap-4 py-3">
          <div class="min-w-0">
            <p class="text-[13.5px] font-medium">Accept remote agents</p>
            <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">
              Lets a Claude or ChatGPT connector you approve claim the reasoning tasks you allow it and propose actions for you to review.
              Remote agents cannot submit applications, send email, browse or change settings. Turning this off cuts every connection at once.
              <RouterLink to="/system" class="font-medium text-accent hover:underline">Manage connections</RouterLink>
            </p>
          </div>
          <ToggleSwitch :model-value="settings.data.value.flags.mcp_enabled" label="Accept remote agents" :disabled="flagAction.pending.value" @update:model-value="setFlag('mcp_enabled', $event)" />
        </div>
      </div>
    </section>

    <div class="mt-6 grid gap-6 xl:grid-cols-2">
      <section v-for="g in groups" :key="g.key" class="card p-5" :aria-labelledby="`g-${g.key}`">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <h2 :id="`g-${g.key}`" class="text-[15px] font-semibold">{{ g.title }}</h2>
            <p v-if="g.body" class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{{ g.body }}</p>
          </div>
          <div class="flex gap-2">
            <button v-if="changedIn(g.keys).length" class="btn btn-quiet" type="button" @click="resetGroup(g.keys)">Reset</button>
            <button class="btn btn-primary" type="button" :disabled="!changedIn(g.keys).length || !!groupProblem(g.keys) || save.pending.value" @click="saveGroup(g.keys, g.key)">
              {{ savingGroup.key === g.key ? "Saving" : "Save" }}
            </button>
          </div>
        </div>
        <ErrorBanner v-if="savingGroup.failed === g.key" :message="save.error.value" class="mt-3" />
        <p v-if="changedIn(g.keys).length && groupProblem(g.keys)" class="mt-3 text-[12.5px] text-danger" role="alert">{{ groupProblem(g.keys) }}</p>
        <div class="mt-3 divide-y divide-line">
          <label v-for="s in g.items" :key="s.key" class="grid items-center gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_120px]">
            <span class="min-w-0">
              <span class="block text-[13px] font-medium">{{ LABELS[s.key] ?? humanize(s.key) }}</span>
              <span class="block text-[12px] text-ink-3">{{ s.description }} <span class="num">({{ s.min }} to {{ s.max }})</span></span>
            </span>
            <input class="field num w-full" type="number" :min="s.min" :max="s.max" step="1" :value="valueOf(s)" @input="drafts[s.key] = ($event.target as HTMLInputElement).value" />
          </label>
        </div>
        <p v-if="g.key === 'scoring'" class="mt-3 flex items-center justify-between rounded-lg px-3 py-2 text-[13px]" :class="weightSum === 100 ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'" aria-live="polite">
          <span>Weights total</span><span class="num font-medium">{{ weightSum }} of 100</span>
        </p>
      </section>
    </div>

    <section class="mt-8" aria-labelledby="comp-h">
      <h2 id="comp-h" class="text-[15px] font-semibold">Compensation and location by department</h2>
      <p class="mb-4 text-[13px] text-ink-3">The target is what the scorer aims for. The flexible minimum is the lowest pay accepted, and hard floors reject a role outright before any model reads it.</p>
      <ErrorBanner :message="candidate.error.value" @retry="candidate.reload()" />
      <SkeletonRows v-if="candidate.loading.value && !candidate.data.value" :rows="3" />
      <p v-else-if="candidate.data.value && !candidate.data.value.categories.length" class="text-[13px] text-ink-3">No departments configured.</p>
      <div v-else class="space-y-4">
        <CategoryCompensation v-for="c in candidate.data.value?.categories ?? []" :key="c.key" :category="c" @saved="candidate.reload(true)" />
      </div>
    </section>
  </template>
</template>
