<script setup lang="ts">
import type { CategoryDto } from "@ra/shared/api-types";
import { computed, reactive, watch } from "vue";
import ErrorBanner from "./ErrorBanner.vue";
import { api } from "../lib/api";
import { useAction } from "../lib/use-async";

const props = defineProps<{ category: CategoryDto }>();
const emit = defineEmits<{ saved: [] }>();
const action = useAction();

const MONEY = [
  ["preferredAnnualTarget", "Preferred annual target"],
  ["flexibleAnnualMinimum", "Flexible annual minimum"],
  ["minAnnualSalaryFullTime", "Full-time annual floor"],
  ["minHourlyRate", "Hourly floor"],
  ["minHourlyRateWithMedical", "Hourly floor with confirmed medical"],
  ["partTimeMinHourlyWithMedical", "Part-time hourly, needs medical"],
  ["lightPresenceRelocationFloor", "Out-of-state light presence floor"],
  ["fullRelocationFloor", "Full relocation floor"],
] as const;
type MoneyKey = (typeof MONEY)[number][0];

function fromCategory(c: CategoryDto) {
  return {
    money: Object.fromEntries(MONEY.map(([k]) => [k, c[k] == null ? "" : String(c[k])])) as Record<MoneyKey, string | number>,
    flexibleMinimumRequiresBenefits: c.flexibleMinimumRequiresBenefits,
    allowUsRemote: c.allowUsRemote,
    regions: c.searchRegions.join(", "),
  };
}
const draft = reactive(fromCategory(props.category));
watch(() => props.category, (c) => Object.assign(draft, fromCategory(c)));

const regionList = computed(() => [...new Set(draft.regions.split(",").map((r) => r.trim()).filter(Boolean))]);
const regionError = computed(() => {
  const bad = regionList.value.find((r) => r.length < 2 || r.length > 60);
  if (bad) return `"${bad}" must be 2 to 60 characters.`;
  return regionList.value.length > 40 ? "Up to 40 regions." : null;
});

const toNumber = (v: string | number) => (String(v).trim() === "" ? null : Number(v));
const body = computed(() => ({
  ...Object.fromEntries(MONEY.map(([k]) => [k, toNumber(draft.money[k])])),
  flexibleMinimumRequiresBenefits: draft.flexibleMinimumRequiresBenefits,
  allowUsRemote: draft.allowUsRemote,
  searchRegions: regionList.value,
}));
const dirty = computed(() => {
  const c = props.category;
  const b = body.value as Record<string, unknown>;
  return (
    MONEY.some(([k]) => b[k] !== c[k]) ||
    draft.flexibleMinimumRequiresBenefits !== c.flexibleMinimumRequiresBenefits ||
    draft.allowUsRemote !== c.allowUsRemote ||
    regionList.value.join("|") !== c.searchRegions.join("|")
  );
});

async function save() {
  const ok = await action.run(() => api.patch(`/categories/${props.category.key}`, body.value));
  if (ok !== undefined) emit("saved");
}
</script>

<template>
  <article class="card p-5" :aria-labelledby="`cat-${category.key}`">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h3 :id="`cat-${category.key}`" class="text-[14.5px] font-semibold">{{ category.label }}<span v-if="!category.enabled" class="font-normal text-ink-3"> · disabled</span></h3>
        <p class="mt-0.5 text-[12.5px] text-ink-3">Leave a figure empty for no floor. Hourly figures compare against listed hourly pay; annual figures against annualized pay.</p>
      </div>
      <button class="btn btn-primary" type="button" :disabled="!dirty || !!regionError || action.pending.value" @click="save">Save {{ category.label }}</button>
    </div>
    <ErrorBanner :message="action.error.value" class="mt-3" />
    <div class="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      <label v-for="[key, label] in MONEY" :key="key" class="block min-w-0">
        <span class="label block min-h-[2.4em]">{{ label }}</span>
        <input v-model="draft.money[key]" class="field num mt-1 w-full" type="number" min="0" max="1000000" step="any" placeholder="None" />
      </label>
    </div>
    <div class="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div class="space-y-2.5 text-[13px]">
        <label class="flex items-start gap-2">
          <input v-model="draft.flexibleMinimumRequiresBenefits" type="checkbox" class="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
          <span><span class="text-ink">Flexible minimum requires benefits</span><span class="block text-[12px] text-ink-3">Accept pay between the flexible minimum and the target only with confirmed medical.</span></span>
        </label>
        <label class="flex items-start gap-2">
          <input v-model="draft.allowUsRemote" type="checkbox" class="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
          <span><span class="text-ink">Allow US remote</span><span class="block text-[12px] text-ink-3">Remote roles open to US residents count, wherever the employer is.</span></span>
        </label>
      </div>
      <label class="block min-w-0">
        <span class="label">Search regions</span>
        <input v-model="draft.regions" class="field mt-1 w-full" type="text" placeholder="Separate with commas" :aria-describedby="`regions-${category.key}`" />
        <span :id="`regions-${category.key}`" class="mt-1 block text-[12px]" :class="regionError ? 'text-danger' : 'text-ink-3'">
          {{ regionError ?? (regionList.length ? `${regionList.length} ${regionList.length === 1 ? "region" : "regions"}: ${regionList.join(" · ")}` : "No regions. Scouting uses the location rules only.") }}
        </span>
      </label>
    </div>
  </article>
</template>
