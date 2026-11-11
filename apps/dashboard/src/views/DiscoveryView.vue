<script setup lang="ts">
import type { JobListItemDto } from "@ra/shared/api-types";
import { ref, watch } from "vue";
import { useRouter } from "vue-router";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import TierBadge from "../components/TierBadge.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { CATEGORY_LABEL, count, dateOnly, humanize, relative, where } from "../lib/format";

const router = useRouter();
const view = ref<"inbox" | "filtered" | "all">("inbox");
const category = ref("");
const q = ref("");
const page = ref(0);
const PAGE = 50;
const items = ref<JobListItemDto[]>([]);
const total = ref(0);
const loading = ref(true);
const error = ref<string | null>(null);

async function load() {
  loading.value = true;
  try {
    const params = new URLSearchParams({ view: view.value, limit: String(PAGE), offset: String(page.value * PAGE) });
    if (category.value) params.set("category", category.value);
    if (q.value.trim()) params.set("q", q.value.trim());
    const res = await api.get<{ items: JobListItemDto[]; total: number }>(`/jobs?${params}`);
    items.value = res.items;
    total.value = res.total;
    error.value = null;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

let debounce: ReturnType<typeof setTimeout> | undefined;
watch([view, category], () => {
  page.value = 0;
  void load();
}, { immediate: true });
watch(q, () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    page.value = 0;
    void load();
  }, 300);
});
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
</script>

<template>
  <PageHeader title="Discovery" subtitle="Every in-category role found on public employer job boards. Filtered roles keep the exact rule that removed them, so nothing disappears silently." />
  <div class="mb-4 flex flex-wrap items-center gap-2">
    <div class="flex rounded-lg border border-line bg-surface p-0.5" role="tablist" aria-label="View">
      <button v-for="t in TABS" :key="t.value" type="button" role="tab" :aria-selected="view === t.value" class="rounded-md px-3 py-1.5 text-[13px] transition-colors" :class="view === t.value ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'" @click="view = t.value">{{ t.label }}</button>
    </div>
    <select v-model="category" class="field" aria-label="Category">
      <option value="">All categories</option>
      <option v-for="(label, key) in CATEGORY_LABEL" :key="key" :value="key">{{ label }}</option>
    </select>
    <input v-model="q" class="field w-full sm:w-64" type="search" placeholder="Search title or employer" aria-label="Search" />
    <span class="num ml-auto text-[12.5px] text-ink-3">{{ count(total) }} roles</span>
  </div>

  <ErrorBanner :message="error" @retry="load" />
  <SkeletonRows v-if="loading && !items.length" :rows="8" />
  <EmptyState
    v-else-if="!items.length"
    :title="view === 'filtered' ? 'Nothing filtered out' : 'No roles yet'"
    :body="view === 'inbox' ? 'Run discovery from the Overview. New roles from public Greenhouse, Lever and Ashby boards land here, pre-screened before any model sees them.' : 'Try another category or search.'"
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
            <th class="hidden text-right xl:table-cell">Score</th>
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
            <td><UiPill :tone="STATUS_TONE[job.pipelineStatus]">{{ humanize(job.pipelineStatus) }}</UiPill><span v-if="!job.isActive" class="ml-1 text-[11.5px] text-ink-3">closed</span></td>
            <td class="num hidden text-right text-ink-2 xl:table-cell">{{ job.prescreenScore }}</td>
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
              <UiPill v-if="job.salaryLabel" mono>{{ job.salaryLabel }}</UiPill>
            </div>
            <p v-if="job.pipelineStatus === 'prescreen_rejected'" class="mt-1 text-[12px] text-ink-3">{{ job.prescreenReasons[0] }}</p>
          </div>
        </RouterLink>
      </li>
    </ul>
    <div class="mt-4 flex items-center justify-between text-[13px]">
      <button class="btn" type="button" :disabled="page === 0" @click="page -= 1">Previous</button>
      <span class="num text-ink-3">{{ page * PAGE + 1 }}–{{ Math.min((page + 1) * PAGE, total) }} of {{ count(total) }}</span>
      <button class="btn" type="button" :disabled="(page + 1) * PAGE >= total" @click="page += 1">Next</button>
    </div>
  </template>
</template>
