<script setup lang="ts">
import type { MetricsDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { api } from "../lib/api";
import { count, duration, tokens } from "../lib/format";

const days = ref(30);
const data = ref<MetricsDto | null>(null);
const error = ref<string | null>(null);
async function load() {
  try {
    data.value = await api.get<MetricsDto>(`/metrics?days=${days.value}`);
    error.value = null;
  } catch (err) {
    error.value = (err as Error).message;
  }
}
watch(days, load, { immediate: true });

const funnel = computed(() => {
  const f = data.value?.funnel;
  if (!f) return [];
  const rows = [
    ["Discovered", f.discovered], ["In scope", f.inScope], ["Triaged", f.triaged], ["Advanced", f.advanced],
    ["Audited", f.evaluated], ["Shortlisted", f.shortlisted], ["Applications", f.applications], ["Submitted", f.submitted],
  ] as const;
  const max = Math.max(1, ...rows.map(([, v]) => v));
  return rows.map(([label, value]) => ({ label, value, pct: (value / max) * 100 }));
});

// Shortlist yield per daily run, from the stored snapshots.
const trend = computed(() => (data.value?.snapshots ?? []).map((s) => ({ date: s.date, shortlisted: s.metrics.newly_shortlisted ?? 0, inScope: s.metrics.new_jobs_in_scope ?? 0 })));
const trendMax = computed(() => Math.max(1, ...trend.value.map((t) => t.inScope)));
</script>

<template>
  <PageHeader title="Metrics" subtitle="Computed from the database only — no simulated figures. Discovery was never the bottleneck; watch what happens after the shortlist.">
    <select v-model.number="days" class="field" aria-label="Period"><option :value="7">7 days</option><option :value="30">30 days</option><option :value="90">90 days</option></select>
  </PageHeader>
  <ErrorBanner :message="error" @retry="load" />
  <SkeletonRows v-if="!data" :rows="6" />
  <template v-else>
    <section class="card p-5" aria-labelledby="f-h">
      <h2 id="f-h" class="text-[15px] font-semibold">Funnel</h2>
      <ul class="mt-4 space-y-2">
        <li v-for="row in funnel" :key="row.label" class="grid grid-cols-[100px_minmax(0,1fr)_56px] items-center gap-3 text-[13px]">
          <span class="text-ink-2">{{ row.label }}</span>
          <span class="h-2.5 rounded-full bg-surface-2"><span class="block h-2.5 rounded-full bg-ink" :style="{ width: `${Math.max(row.value ? 1.5 : 0, row.pct)}%` }" /></span>
          <span class="num text-right">{{ count(row.value) }}</span>
        </li>
      </ul>
    </section>

    <section class="card mt-6 p-5" aria-labelledby="t-h">
      <h2 id="t-h" class="text-[15px] font-semibold">Per daily run</h2>
      <EmptyState v-if="!trend.length" class="mt-3" title="No completed runs yet" body="Each finished run stores a snapshot of its numbers; the history builds from there." />
      <div v-else class="mt-4 overflow-x-auto">
        <div class="flex h-40 min-w-max items-end gap-2" role="img" :aria-label="`In-scope and shortlisted roles over ${trend.length} runs`">
          <div v-for="t in trend" :key="t.date" class="flex w-9 flex-col items-center gap-1">
            <div class="flex w-full flex-1 items-end gap-0.5">
              <span class="block w-1/2 rounded-t bg-surface-3" :style="{ height: `${(t.inScope / trendMax) * 100}%` }" :title="`${t.inScope} in scope`" />
              <span class="block w-1/2 rounded-t bg-ink" :style="{ height: `${(t.shortlisted / trendMax) * 100}%` }" :title="`${t.shortlisted} shortlisted`" />
            </div>
            <span class="num text-[10.5px] text-ink-3">{{ t.date.slice(5) }}</span>
          </div>
        </div>
        <p class="mt-2 text-[12px] text-ink-3"><span class="mr-1 inline-block h-2 w-2 rounded-sm bg-surface-3" />new in scope · <span class="mx-1 inline-block h-2 w-2 rounded-sm bg-ink" />newly shortlisted</p>
      </div>
    </section>

    <div class="mt-6 grid gap-6 lg:grid-cols-2">
      <section class="card overflow-x-auto" aria-labelledby="c-h">
        <h2 id="c-h" class="px-4 pt-4 text-[15px] font-semibold">By category</h2>
        <table class="table mt-2"><thead><tr><th>Category</th><th class="text-right">In scope</th><th class="text-right">Audited</th><th class="text-right">Shortlisted</th></tr></thead>
          <tbody><tr v-for="c in data.byCategory" :key="c.category"><td>{{ c.category }}</td><td class="num text-right">{{ c.inScope }}</td><td class="num text-right">{{ c.evaluated }}</td><td class="num text-right">{{ c.shortlisted }}</td></tr></tbody>
        </table>
      </section>
      <section class="card overflow-x-auto" aria-labelledby="s-h">
        <h2 id="s-h" class="px-4 pt-4 text-[15px] font-semibold">By source</h2>
        <table class="table mt-2"><thead><tr><th>Source</th><th class="text-right">In scope</th><th class="text-right">Shortlisted</th></tr></thead>
          <tbody>
            <tr v-for="s in data.bySource" :key="s.source"><td>{{ s.source }}</td><td class="num text-right">{{ s.inScope }}</td><td class="num text-right">{{ s.shortlisted }}</td></tr>
            <tr v-if="!data.bySource.length"><td colspan="3" class="text-ink-3">No in-scope roles in this period.</td></tr>
          </tbody>
        </table>
      </section>
    </div>

    <section class="card mt-6 overflow-x-auto" aria-labelledby="u-h">
      <h2 id="u-h" class="px-4 pt-4 text-[15px] font-semibold">Agent usage</h2>
      <p class="px-4 text-[12.5px] text-ink-3">Token counts as reported by Claude Code. Runs use your subscription; any dollar figure Claude reports is notional, not a charge.</p>
      <table class="table mt-2"><thead><tr><th>Agent</th><th class="text-right">Runs</th><th class="text-right">Succeeded</th><th class="text-right">Failed</th><th class="text-right">Avg time</th><th class="text-right">Tokens in / out</th></tr></thead>
        <tbody>
          <tr v-for="a in data.agentUsage" :key="a.agentKey"><td>{{ a.agentName }}</td><td class="num text-right">{{ a.runs }}</td><td class="num text-right">{{ a.succeeded }}</td><td class="num text-right" :class="a.failed ? 'text-danger' : ''">{{ a.failed }}</td><td class="num text-right">{{ duration(a.avgDurationMs) }}</td><td class="num text-right">{{ tokens(a.inputTokens) }} / {{ tokens(a.outputTokens) }}</td></tr>
          <tr v-if="!data.agentUsage.length"><td colspan="6" class="text-ink-3">No agent runs in this period.</td></tr>
        </tbody>
      </table>
    </section>

    <section v-if="data.guardAdjustments.length" class="card mt-6 p-5" aria-labelledby="g-h">
      <h2 id="g-h" class="text-[15px] font-semibold">Where your rules overrode the auditor</h2>
      <p class="mt-1 text-[12.5px] text-ink-3">Frequent overrides mean the auditor's prompt needs tightening.</p>
      <ul class="mt-3 space-y-1 text-[13px]"><li v-for="g in data.guardAdjustments" :key="g.adjustment" class="flex justify-between gap-4"><span class="text-ink-2">{{ g.adjustment }}</span><span class="num">{{ g.count }}</span></li></ul>
    </section>
  </template>
</template>
