<script setup lang="ts">
import type { JobListItemDto } from "@ra/shared/api-types";
import { computed, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import RoutingPill from "../components/RoutingPill.vue";
import ScoreValue from "../components/ScoreValue.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import TierBadge from "../components/TierBadge.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { CATEGORY_LABEL, count, dateOnly, humanize, relative, where } from "../lib/format";
import { applicationTone, statusLabel } from "../lib/pipeline";

const router = useRouter();
const view = ref<"inbox" | "filtered" | "all">("inbox");
const q = ref("");
const page = ref(0);
const PAGE = 50;
const items = ref<JobListItemDto[]>([]);
const total = ref(0);
const loading = ref(true);
const error = ref<string | null>(null);
const showFilters = ref(false);

const EMPTY_FILTERS = { category: "", minScore: "", minPay: "", payListed: false, location: "", remote: "", source: "", freshDays: "", application: "" };
const filters = reactive({ ...EMPTY_FILTERS });
const activeFilterCount = computed(() => (Object.keys(EMPTY_FILTERS) as (keyof typeof EMPTY_FILTERS)[]).filter((k) => filters[k] !== EMPTY_FILTERS[k]).length);

function clearFilters() {
  Object.assign(filters, EMPTY_FILTERS);
}

function buildParams(): URLSearchParams {
  const params = new URLSearchParams({ view: view.value, limit: String(PAGE), offset: String(page.value * PAGE) });
  if (q.value.trim()) params.set("q", q.value.trim());
  if (filters.category) params.set("category", filters.category);
  const minScore = String(filters.minScore).trim();
  if (minScore !== "" && Number.isFinite(Number(minScore))) params.set("minScore", String(Math.min(100, Math.max(0, Math.round(Number(minScore))))));
  const minPay = String(filters.minPay).trim();
  if (minPay !== "" && Number.isFinite(Number(minPay))) params.set("minPay", String(Math.max(0, Math.round(Number(minPay)))));
  if (filters.payListed) params.set("payListed", "true");
  if (filters.location.trim()) params.set("location", filters.location.trim());
  if (filters.remote) params.set("remote", filters.remote);
  if (filters.source) params.set("source", filters.source);
  if (filters.freshDays) params.set("freshDays", filters.freshDays);
  if (filters.application) params.set("application", filters.application);
  return params;
}

let requestSeq = 0;
async function load() {
  const seq = ++requestSeq;
  loading.value = true;
  try {
    const res = await api.get<{ items: JobListItemDto[]; total: number }>(`/jobs?${buildParams()}`);
    if (seq !== requestSeq) return;
    items.value = res.items;
    total.value = res.total;
    error.value = null;
  } catch (err) {
    if (seq === requestSeq) error.value = (err as Error).message;
  } finally {
    if (seq === requestSeq) loading.value = false;
  }
}

let debounce: ReturnType<typeof setTimeout> | undefined;
function reloadFromStart(delay: number) {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    if (page.value !== 0) page.value = 0;
    else void load();
  }, delay);
}
watch(view, () => reloadFromStart(0), { immediate: true });
watch(q, () => reloadFromStart(300));
watch(filters, () => reloadFromStart(300), { deep: true });
watch(page, load);

const STATUS_TONE: Record<string, "neutral" | "ok" | "warn" | "danger" | "accent"> = {
  shortlisted: "ok",
  awaiting_triage: "accent",
  awaiting_evaluation: "accent",
  evaluated: "neutral",
  triage_rejected: "neutral",
  prescreen_rejected: "neutral",
  dismissed: "neutral",
};
const TABS = [
  { value: "inbox", label: "In the pipeline" },
  { value: "filtered", label: "Filtered out" },
  { value: "all", label: "Everything" },
] as const;
const SOURCES = [
  ["greenhouse", "Greenhouse"],
  ["lever", "Lever"],
  ["ashby", "Ashby"],
  ["smartrecruiters", "SmartRecruiters"],
  ["workable", "Workable"],
  ["jsonld", "Careers page markup"],
] as const;
const FRESHNESS = [
  ["1", "Last 24 hours"],
  ["3", "Last 3 days"],
  ["7", "Last 7 days"],
  ["14", "Last 14 days"],
  ["30", "Last 30 days"],
] as const;
const APPLICATION_STATES = [
  ["none", "No application"],
  ["any", "Has an application"],
  ["active", "In preparation"],
  ["submitted", "Submitted"],
  ["blocked", "Blocked"],
] as const;
</script>

<template>
  <PageHeader title="Discovery" subtitle="Every in-category role found on public employer job boards. Filtered roles keep the exact rule that removed them, so nothing disappears silently." />
  <div class="mb-3 flex flex-wrap items-center gap-2">
    <div class="flex max-w-full overflow-x-auto rounded-lg border border-line bg-surface p-0.5" role="tablist" aria-label="View">
      <button v-for="t in TABS" :key="t.value" type="button" role="tab" :aria-selected="view === t.value" class="rounded-md px-3 py-1.5 text-[13px] whitespace-nowrap transition-colors" :class="view === t.value ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'" @click="view = t.value">{{ t.label }}</button>
    </div>
    <input v-model="q" class="field w-full sm:w-64" type="search" placeholder="Search title or employer" aria-label="Search title or employer" />
    <button type="button" class="btn lg:hidden" aria-controls="discovery-filters" :aria-expanded="showFilters" @click="showFilters = !showFilters">
      Filters<span v-if="activeFilterCount" class="num rounded bg-accent-soft px-1 text-[11px] text-accent">{{ activeFilterCount }}</span>
    </button>
    <span class="num ml-auto text-[12.5px] text-ink-3">{{ count(total) }} roles</span>
  </div>

  <form
    id="discovery-filters"
    class="card mb-4 gap-3 p-3 sm:grid-cols-3 lg:grid lg:grid-cols-4 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
    :class="showFilters ? 'grid grid-cols-2' : 'hidden'"
    aria-label="Filters"
    @submit.prevent
  >
    <label class="block min-w-0"><span class="label">Department</span>
      <select v-model="filters.category" class="field mt-1 w-full">
        <option value="">All departments</option>
        <option v-for="(label, key) in CATEGORY_LABEL" :key="key" :value="key">{{ label }}</option>
      </select>
    </label>
    <label class="block min-w-0"><span class="label">Minimum score</span>
      <input v-model="filters.minScore" class="field num mt-1 w-full" type="number" min="0" max="100" step="5" inputmode="numeric" placeholder="Any" />
    </label>
    <div class="min-w-0">
      <label class="block"><span class="label">Minimum annual pay</span>
        <input v-model="filters.minPay" class="field num mt-1 w-full" type="number" min="0" step="5000" inputmode="numeric" placeholder="Any" />
      </label>
      <label class="mt-1.5 flex items-center gap-1.5 text-[12px] text-ink-2">
        <input v-model="filters.payListed" type="checkbox" class="h-3.5 w-3.5 accent-[var(--accent)]" /> Pay listed only
      </label>
    </div>
    <label class="block min-w-0"><span class="label">Location</span>
      <input v-model="filters.location" class="field mt-1 w-full" type="text" placeholder="City or state" />
    </label>
    <label class="block min-w-0"><span class="label">Workplace</span>
      <select v-model="filters.remote" class="field mt-1 w-full">
        <option value="">Any workplace</option>
        <option value="remote">Remote</option>
        <option value="hybrid">Hybrid</option>
        <option value="onsite">On site</option>
      </select>
    </label>
    <label class="block min-w-0"><span class="label">Source</span>
      <select v-model="filters.source" class="field mt-1 w-full">
        <option value="">All sources</option>
        <option v-for="[value, label] in SOURCES" :key="value" :value="value">{{ label }}</option>
      </select>
    </label>
    <label class="block min-w-0"><span class="label">Posted</span>
      <select v-model="filters.freshDays" class="field mt-1 w-full">
        <option value="">Any time</option>
        <option v-for="[value, label] in FRESHNESS" :key="value" :value="value">{{ label }}</option>
      </select>
    </label>
    <label class="block min-w-0"><span class="label">Application</span>
      <select v-model="filters.application" class="field mt-1 w-full">
        <option value="">Any state</option>
        <option v-for="[value, label] in APPLICATION_STATES" :key="value" :value="value">{{ label }}</option>
      </select>
    </label>
    <div class="col-span-full flex items-end xl:col-span-1 xl:row-span-2 xl:row-start-1 xl:col-start-5">
      <button type="button" class="btn btn-quiet w-full justify-center" :disabled="!activeFilterCount" @click="clearFilters">Clear filters</button>
    </div>
  </form>

  <ErrorBanner :message="error" @retry="load" />
  <SkeletonRows v-if="loading && !items.length" :rows="8" />
  <EmptyState
    v-else-if="!items.length"
    :title="view === 'filtered' ? 'Nothing filtered out' : 'No roles yet'"
    :body="activeFilterCount || q ? 'No role matches these filters. Loosen or clear them to see more.' : view === 'inbox' ? 'Run discovery from the Overview. New roles from public job boards and careers pages land here, pre-screened before any model sees them.' : 'Nothing in this view yet.'"
  />
  <template v-else>
    <!-- Desktop: dense table -->
    <div class="card hidden overflow-x-auto md:block">
      <table class="table">
        <thead>
          <tr>
            <th class="w-10"><span class="sr-only">Tier</span></th>
            <th>Role</th>
            <th class="hidden xl:table-cell">Where</th>
            <th>Pay</th>
            <th>Status</th>
            <th>Score</th>
            <th class="hidden xl:table-cell">Posted</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="job in items" :key="job.id" class="row-link" tabindex="0" @click="router.push(`/jobs/${job.id}`)" @keydown.enter="router.push(`/jobs/${job.id}`)">
            <td><TierBadge :tier="job.tier" /></td>
            <td class="max-w-[360px]">
              <p class="truncate font-medium text-ink">{{ job.title }}</p>
              <p class="truncate text-[12px] text-ink-3">{{ job.employer }} · {{ CATEGORY_LABEL[job.categoryKey ?? ""] ?? "—" }}<span class="xl:hidden"> · {{ where(job) }}</span></p>
              <p v-if="job.pipelineStatus === 'prescreen_rejected'" class="mt-0.5 truncate text-[12px] text-ink-3">{{ job.prescreenReasons[0] }}</p>
            </td>
            <td class="hidden max-w-[200px] truncate text-ink-2 xl:table-cell" :title="where(job)">{{ where(job) }}</td>
            <td class="num whitespace-nowrap text-ink-2">{{ job.salaryLabel ?? "—" }}</td>
            <td>
              <div class="flex flex-wrap items-center gap-1">
                <UiPill :tone="STATUS_TONE[job.pipelineStatus]">{{ humanize(job.pipelineStatus) }}</UiPill>
                <span v-if="!job.isActive" class="text-[11.5px] text-ink-3">closed</span>
              </div>
              <div v-if="job.applicationStatus || job.isTest" class="mt-1 flex flex-wrap gap-1">
                <UiPill v-if="job.applicationStatus" :tone="applicationTone(job.applicationStatus)">{{ statusLabel(job.applicationStatus) }}</UiPill>
                <UiPill v-if="job.isTest" tone="warn">test fixture</UiPill>
              </div>
            </td>
            <td class="whitespace-nowrap">
              <ScoreValue :score="job.qualificationScore" />
              <div v-if="job.routing" class="mt-1"><RoutingPill :routing="job.routing" /></div>
            </td>
            <td class="hidden whitespace-nowrap text-[12.5px] text-ink-3 xl:table-cell" :title="dateOnly(job.postedAt)">{{ job.postedAt ? relative(job.postedAt) : "—" }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <!-- Mobile: stacked rows -->
    <ul class="card divide-y divide-line md:hidden">
      <li v-for="job in items" :key="job.id">
        <RouterLink :to="`/jobs/${job.id}`" class="flex gap-3 px-4 py-3">
          <TierBadge :tier="job.tier" />
          <div class="min-w-0 flex-1">
            <p class="text-[14px] leading-snug font-medium">{{ job.title }}</p>
            <p class="mt-0.5 text-[12.5px] text-ink-3">{{ job.employer }} · {{ where(job) }}</p>
            <div class="mt-1.5 flex flex-wrap gap-1.5">
              <UiPill :tone="STATUS_TONE[job.pipelineStatus]">{{ humanize(job.pipelineStatus) }}</UiPill>
              <UiPill v-if="job.qualificationScore != null" mono>{{ job.qualificationScore }}/100</UiPill>
              <RoutingPill :routing="job.routing" />
              <UiPill v-if="job.applicationStatus" :tone="applicationTone(job.applicationStatus)">{{ statusLabel(job.applicationStatus) }}</UiPill>
              <UiPill v-if="job.isTest" tone="warn">test fixture</UiPill>
              <UiPill v-if="job.salaryLabel" mono>{{ job.salaryLabel }}</UiPill>
            </div>
            <p v-if="job.pipelineStatus === 'prescreen_rejected'" class="mt-1 text-[12px] text-ink-3">{{ job.prescreenReasons[0] }}</p>
          </div>
        </RouterLink>
      </li>
    </ul>
    <div class="mt-4 flex items-center justify-between text-[13px]">
      <button class="btn" type="button" :disabled="page === 0" @click="page -= 1">Previous</button>
      <span class="num text-ink-3">{{ page * PAGE + 1 }} to {{ Math.min((page + 1) * PAGE, total) }} of {{ count(total) }}</span>
      <button class="btn" type="button" :disabled="(page + 1) * PAGE >= total" @click="page += 1">Next</button>
    </div>
  </template>
</template>
