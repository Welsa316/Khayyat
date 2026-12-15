<script setup lang="ts">
import type { MetricsDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { api } from "../lib/api";
import { count, duration, tokens } from "../lib/format";

const days = ref<number | "all">(30);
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

// The cohort: real jobs first seen in the period, followed through each stage.
// Bars are each stage's share of the roles discovered.
const stages = computed(() => {
  const s = data.value?.funnel.stages;
  if (!s) return [];
  const rows = [
    ["Discovered", s.discovered, "New roles first seen in the period"],
    ["In scope", s.inScope, "Passed the prescreen"],
    ["Triaged", s.triaged, "Read by a recruiter agent"],
    ["Advanced", s.advanced, "Sent on for an eligibility audit"],
    ["Audited", s.audited, "Eligibility audit finished"],
    ["Shortlisted", s.shortlisted, "Priority or secondary"],
    ["Application opened", s.applications, ""],
    ["Prepared", s.prepared, "Documents passed QA"],
    ["Approved", s.approved, "You approved the submission"],
    ["Attempted", s.attempted, "A submission was started"],
    ["Submitted", s.submitted, "Recorded as sent"],
    ["Confirmed", s.confirmed, "Backed by evidence"],
  ] as const;
  const top = Math.max(1, s.discovered);
  return rows.map(([label, value, hint]) => ({ label, value, hint, pct: (value / top) * 100 }));
});
const leaving = computed(() => {
  const f = data.value?.funnel;
  if (!f) return [];
  const sum = (rs: { n: number }[]) => rs.reduce((a, r) => a + r.n, 0);
  return [
    { key: "prescreen", title: "At the prescreen", total: sum(f.rejections.prescreen), reasons: f.rejections.prescreen, pending: null },
    { key: "triage", title: "At triage", total: sum(f.rejections.triage), reasons: f.rejections.triage, pending: f.pending.awaitingTriage ? `${f.pending.awaitingTriage} still waiting for triage` : null },
    { key: "audit", title: "At the audit", total: sum(f.rejections.audit), reasons: f.rejections.audit, pending: f.pending.awaitingAudit ? `${f.pending.awaitingAudit} still waiting for an audit` : null },
  ];
});
// Response rates on a handful of applications swing wildly; show the counts.
const outcome = (n: number, of: number) => (of ? `${n} of ${of}` : "—");
const periodLabel = computed(() => (days.value === "all" ? "all time" : `the last ${days.value} days`));

// Shortlist yield per daily run, from the stored snapshots.
const trend = computed(() => (data.value?.snapshots ?? []).map((s) => ({ date: s.date, shortlisted: s.metrics.newly_shortlisted ?? 0, inScope: s.metrics.new_jobs_in_scope ?? 0 })));
const trendMax = computed(() => Math.max(1, ...trend.value.map((t) => t.inScope)));
</script>

<template>
  <PageHeader title="Metrics" subtitle="Computed from the database only — no simulated figures. Discovery was never the bottleneck; watch what happens after the shortlist.">
    <select v-model="days" class="field" aria-label="Period"><option :value="7">7 days</option><option :value="30">30 days</option><option :value="90">90 days</option><option value="all">All time</option></select>
  </PageHeader>
  <ErrorBanner :message="error" @retry="load" />
  <SkeletonRows v-if="!data" :rows="6" />
  <template v-else>
    <div class="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
      <section class="card p-5" aria-labelledby="f-h">
        <h2 id="f-h" class="text-[15px] font-semibold">Funnel</h2>
        <p class="mt-0.5 text-[12.5px] text-ink-3">Real roles first seen in {{ periodLabel }}, followed to where each one is now. Test data is excluded.</p>
        <dl class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="rounded-lg bg-surface-2 px-3 py-2"><dt class="text-[12px] text-ink-3">Listings seen</dt><dd class="num text-[17px] font-semibold">{{ count(data.funnel.listings.postingsSeen) }}</dd></div>
          <div class="rounded-lg bg-surface-2 px-3 py-2"><dt class="text-[12px] text-ink-3">Unique roles</dt><dd class="num text-[17px] font-semibold">{{ count(data.funnel.listings.uniqueJobs) }}</dd></div>
          <div class="rounded-lg bg-surface-2 px-3 py-2"><dt class="text-[12px] text-ink-3">New</dt><dd class="num text-[17px] font-semibold">{{ count(data.funnel.listings.newJobs) }}</dd></div>
          <div class="rounded-lg bg-surface-2 px-3 py-2"><dt class="text-[12px] text-ink-3">Already known</dt><dd class="num text-[17px] font-semibold">{{ data.funnel.listings.previouslyKnown === null ? "—" : count(data.funnel.listings.previouslyKnown) }}</dd></div>
        </dl>
        <ol class="mt-5 space-y-2.5">
          <li v-for="row in stages" :key="row.label" class="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_3rem] items-center gap-3 text-[13px] sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_3.5rem]">
            <span class="min-w-0">
              <span class="block truncate text-ink">{{ row.label }}</span>
              <span v-if="row.hint" class="hidden truncate text-[11.5px] text-ink-3 sm:block">{{ row.hint }}</span>
            </span>
            <span class="h-2.5 rounded-full bg-surface-2" aria-hidden="true"><span class="block h-2.5 rounded-full bg-ink" :style="{ width: `${Math.max(row.value ? 1.5 : 0, row.pct)}%` }" /></span>
            <span class="num text-right">{{ count(row.value) }}</span>
          </li>
        </ol>
      </section>

      <div class="space-y-6">
        <section class="card p-5" aria-labelledby="o-h">
          <h2 id="o-h" class="text-[15px] font-semibold">After submission</h2>
          <p class="mt-0.5 text-[12.5px] text-ink-3">Of the confirmed applications in this cohort.</p>
          <dl class="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-[13px]">
            <dt class="text-ink-2">Employer replied</dt><dd class="num text-right">{{ outcome(data.funnel.stages.responded, data.funnel.stages.confirmed) }}</dd>
            <dt class="text-ink-2">Interview invitation</dt><dd class="num text-right">{{ outcome(data.funnel.stages.interviews, data.funnel.stages.confirmed) }}</dd>
          </dl>
        </section>
        <section class="card p-5" aria-labelledby="y-h">
          <div class="flex items-baseline justify-between gap-3">
            <h2 id="y-h" class="text-[15px] font-semibold">Waiting on you now</h2>
            <span class="num text-[17px] font-semibold">{{ data.funnel.awaitingYou.total }}</span>
          </div>
          <p v-if="!data.funnel.awaitingYou.total" class="mt-2 text-[13px] text-ink-2">Nothing needs a decision.</p>
          <ul v-else class="mt-3 space-y-1.5 text-[13px]">
            <li v-for="g in data.funnel.awaitingYou.byGroup" :key="g.group" class="flex justify-between gap-4"><span class="text-ink-2">{{ g.group }}</span><span class="num">{{ g.n }}</span></li>
          </ul>
          <RouterLink v-if="data.funnel.awaitingYou.total" to="/actions" class="mt-3 inline-block text-[13px] font-medium text-accent hover:underline">Open Needs you</RouterLink>
        </section>
      </div>
    </div>

    <section class="card mt-6 p-5" aria-labelledby="l-h">
      <h2 id="l-h" class="text-[15px] font-semibold">Where roles leave</h2>
      <p class="mt-0.5 text-[12.5px] text-ink-3">Each role that stopped is counted once, under its main reason. Triage reasons are grouped from the recruiter's written explanation.</p>
      <div class="mt-4 grid gap-6 md:grid-cols-3">
        <div v-for="stage in leaving" :key="stage.key" class="min-w-0">
          <div class="flex items-baseline justify-between gap-3 border-b border-line pb-2">
            <h3 class="text-[13.5px] font-medium">{{ stage.title }}</h3>
            <span class="num text-[13px] text-ink-2">{{ count(stage.total) }}</span>
          </div>
          <p v-if="!stage.reasons.length" class="mt-2 text-[12.5px] text-ink-3">None in this period.</p>
          <ul v-else class="mt-2 space-y-1.5 text-[13px]">
            <li v-for="r in stage.reasons" :key="r.key" class="flex justify-between gap-4"><span class="min-w-0 text-ink-2">{{ r.label }}</span><span class="num shrink-0">{{ count(r.n) }}</span></li>
          </ul>
          <p v-if="stage.pending" class="mt-2 text-[12.5px] text-warn">{{ stage.pending }}</p>
        </div>
      </div>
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
