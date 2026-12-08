<script setup lang="ts">
import type { OverviewDto, PipelineOverviewDto } from "@ra/shared/api-types";
import { computed } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import MarkdownView from "../components/MarkdownView.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StatBlock from "../components/StatBlock.vue";
import TierBadge from "../components/TierBadge.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { CATEGORY_LABEL, count, dateOnly, dateTime, humanize, relative, where } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<OverviewDto>("/overview"), { refreshMs: 20_000 });
const start = useAction();

async function runNow() {
  await start.run(() => api.post("/workflow-runs"));
  await reload(true);
}

const EMPTY_LINE: PipelineOverviewDto = {
  discoveredToday: 0, qualifiedToday: 0, documentsGenerated24h: 0, packagesPassedQa24h: 0, applicationsInPreparation: 0,
  applicationsReady: 0, applicationsBlocked: 0, submittedVerified: 0, submittedUnverified: 0, agentFailures24h: 0, interruptions24h: 0, ladder: { prepared: 0, approved: 0, attempted: 0, submitted: 0, confirmed: 0 }, activity: [],
};
const line = computed(() => data.value?.pipeline ?? EMPTY_LINE);
const ladderSteps = [
  { key: "prepared", label: "Prepared", hint: "documents passed QA; ready to submit" },
  { key: "approved", label: "Approved", hint: "you approved that submission" },
  { key: "attempted", label: "Attempted", hint: "an assisted submission started" },
  { key: "submitted", label: "Submitted", hint: "recorded as sent, confirmed or not" },
  { key: "confirmed", label: "Confirmed", hint: "proof: confirmation page or email" },
] as const;

const funnel = computed(() => {
  const f = data.value?.funnel7d;
  if (!f) return [];
  const rows = [
    { label: "In scope", value: f.inScope },
    { label: "Triaged", value: f.triaged },
    { label: "Advanced", value: f.advanced },
    { label: "Evaluated", value: f.evaluated },
    { label: "Shortlisted", value: f.shortlisted },
  ];
  const max = Math.max(1, ...rows.map((r) => r.value));
  return rows.map((r) => ({ ...r, pct: (r.value / max) * 100 }));
});
</script>

<template>
  <PageHeader title="Overview" :subtitle="data ? `Updated ${dateTime(data.generatedAt)} · times in Central` : 'Your recruiting operation at a glance.'">
    <button class="btn btn-primary" type="button" :disabled="start.pending.value || data?.lastRun?.status === 'running'" @click="runNow">
      {{ data?.lastRun?.status === "running" ? "Run in progress" : start.pending.value ? "Starting…" : "Run discovery now" }}
    </button>
  </PageHeader>
  <ErrorBanner :message="error ?? start.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" />

  <template v-else-if="data">
    <!-- What needs Walid comes first. -->
    <section v-if="data.counts.openHumanActions || data.usageBlocks.length || (data.worker && !data.worker.online) || !data.worker" class="mb-6 space-y-2">
      <RouterLink v-if="data.counts.openHumanActions" to="/actions" class="flex items-center justify-between gap-4 rounded-[10px] border border-warn/30 bg-warn-soft px-4 py-3 text-warn">
        <span class="text-[13.5px] font-medium">{{ data.counts.openHumanActions }} {{ data.counts.openHumanActions === 1 ? "item needs" : "items need" }} you<span v-if="data.counts.highPriorityActions">, {{ data.counts.highPriorityActions }} high priority</span></span>
        <span class="text-[13px]">Open queue →</span>
      </RouterLink>
      <div v-for="b in data.usageBlocks" :key="b.scope + b.blockedUntil" class="rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px] text-ink-2">
        Agent work paused ({{ b.scope }}) until {{ dateTime(b.blockedUntil) }}. Tasks are preserved and resume automatically.
      </div>
      <div v-if="!data.worker" class="rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px] text-ink-2">
        No Mac worker has registered yet. Nothing runs until one does. See System for setup.
      </div>
      <div v-else-if="!data.worker.online" class="rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] text-danger">
        The Mac worker “{{ data.worker.name }}” is offline (last heartbeat {{ relative(data.worker.lastHeartbeatAt) }}). Queued work waits until it returns.
      </div>
    </section>

    <section class="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Key numbers">
      <StatBlock label="Shortlisted" :value="count(data.counts.shortlisted)" :hint="`${data.counts.shortlistedTop} in tier S/A`" to="/shortlist" />
      <StatBlock label="New this week" :value="count(data.counts.newJobs7d)" hint="in-scope roles" to="/discovery" />
      <StatBlock label="Awaiting screening" :value="count(data.counts.awaitingTriage + data.counts.awaitingEvaluation)" :hint="`${data.counts.awaitingTriage} triage · ${data.counts.awaitingEvaluation} audit`" to="/discovery" />
      <StatBlock label="Applications" :value="count(data.counts.applicationsSubmitted)" :hint="`submitted · ${data.counts.applicationsReady} ready`" to="/pipeline" />
    </section>

    <section class="mt-6" aria-labelledby="line-h">
      <div class="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="line-h" class="text-[15px] font-semibold">Production line</h2>
        <RouterLink to="/pipeline" class="text-[13px] text-accent hover:underline">Open the board</RouterLink>
      </div>
      <div class="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatBlock label="Discovered today" :value="count(line.discoveredToday)" hint="new in-scope roles" to="/discovery" />
          <StatBlock label="Qualified today" :value="count(line.qualifiedToday)" hint="cleared the score threshold" to="/discovery" />
          <StatBlock label="Documents, 24h" :value="count(line.documentsGenerated24h)" hint="resumes and cover letters" />
          <StatBlock label="Passed QA, 24h" :value="count(line.packagesPassedQa24h)" hint="complete packages" />
          <StatBlock label="In preparation" :value="count(line.applicationsInPreparation)" hint="research to form prep" to="/pipeline" />
          <StatBlock label="Ready to submit" :value="count(line.applicationsReady)" hint="waiting on you" to="/pipeline" :tone="line.applicationsReady ? 'ok' : 'neutral'" />
          <StatBlock label="Blocked" :value="count(line.applicationsBlocked)" hint="need a decision" to="/actions" :tone="line.applicationsBlocked ? 'warn' : 'neutral'" />
          <StatBlock label="Submitted" :value="count(line.submittedVerified)" :hint="`verified · ${count(line.submittedUnverified)} unverified`" to="/pipeline" />
          <StatBlock label="Agent failures, 24h" :value="count(line.agentFailures24h)" hint="real errors only" to="/activity" :tone="line.agentFailures24h ? 'danger' : 'neutral'" />
          <StatBlock label="Runs interrupted, 24h" :value="count(line.interruptions24h)" hint="sleep or restart" to="/system" :tone="line.interruptions24h ? 'warn' : 'neutral'" />
        </div>
        <div class="flex flex-col gap-6">
        <section class="card p-5" aria-labelledby="ladder-h">
          <h3 id="ladder-h" class="text-[14px] font-semibold">Applications, all time</h3>
          <p class="mt-1 text-[12px] text-ink-3">Each step counted on its own. A hand submission counts as submitted without an approval or attempt.</p>
          <ol class="mt-3 hidden grid-cols-5 gap-2 text-center sm:grid">
            <li v-for="step in ladderSteps" :key="step.key" class="rounded-md border border-line px-1 py-2">
              <p class="num text-[20px] leading-none text-ink">{{ line.ladder[step.key] }}</p>
              <p class="mt-1.5 text-[12px] font-medium text-ink-2">{{ step.label }}</p>
            </li>
          </ol>
          <dl class="mt-3 grid gap-1 text-[12px] text-ink-3">
            <div v-for="step in ladderSteps" :key="`${step.key}-d`" class="flex items-baseline gap-2">
              <dt class="w-20 shrink-0 font-medium text-ink-2">{{ step.label }}</dt>
              <dd class="num w-6 shrink-0 text-right text-[14px] text-ink sm:hidden">{{ line.ladder[step.key] }}</dd>
              <dd class="min-w-0">{{ step.hint }}</dd>
            </div>
          </dl>
        </section>
        <section class="card p-5" aria-labelledby="recent-h">
          <h3 id="recent-h" class="text-[14px] font-semibold">Recent activity</h3>
          <p v-if="!line.activity.length" class="mt-3 text-[13px] text-ink-3">No application activity yet. Qualified roles start moving here after the next discovery run.</p>
          <ol v-else class="mt-3 divide-y divide-line text-[13px]">
            <li v-for="(a, i) in line.activity" :key="`${a.at}-${i}`" class="py-2">
              <RouterLink v-if="a.applicationId" :to="`/applications/${a.applicationId}`" class="block rounded-sm text-ink hover:text-accent">{{ a.label }}</RouterLink>
              <p v-else class="text-ink">{{ a.label }}</p>
              <p class="mt-0.5 text-[12px] text-ink-3">{{ humanize(a.actor) }} · {{ relative(a.at) }}</p>
            </li>
          </ol>
        </section>
        </div>
      </div>
    </section>

    <div class="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <section class="card p-5" aria-labelledby="report-h">
        <div class="flex items-baseline justify-between gap-3">
          <h2 id="report-h" class="text-[15px] font-semibold">Chief of Staff report</h2>
          <span v-if="data.latestReport" class="text-[12px] text-ink-3">{{ dateOnly(data.latestReport.createdAt) }} · {{ data.latestReport.modelUsed ?? "model unknown" }}</span>
        </div>
        <template v-if="data.latestReport">
          <p class="mt-3 text-[17px] leading-snug font-semibold tracking-[-0.01em]">{{ data.latestReport.headline }}</p>
          <div class="mt-3 border-t border-line pt-3"><MarkdownView :source="data.latestReport.contentMd" /></div>
        </template>
        <p v-else class="mt-3 text-[13px] text-ink-3">No report yet. The Chief of Staff writes one at the end of each discovery run, from numbers computed in the database.</p>
      </section>

      <div class="space-y-6">
        <section class="card p-5" aria-labelledby="ops-h">
          <h2 id="ops-h" class="text-[15px] font-semibold">Operations</h2>
          <dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
            <dt class="text-ink-3">Worker</dt>
            <dd class="min-w-0">
              <template v-if="data.worker">
                <UiPill :tone="data.worker.online ? 'ok' : 'danger'">{{ data.worker.online ? "online" : "offline" }}</UiPill>
                <span class="ml-2 text-ink-2">{{ data.worker.name }} · Claude {{ data.worker.claudeAuthMethod === "none" || !data.worker.claudeAuthMethod ? "not signed in" : data.worker.claudeAuthMethod }}</span>
              </template>
              <span v-else class="text-ink-3">not registered</span>
            </dd>
            <dt class="text-ink-3">Last run</dt>
            <dd>
              <RouterLink v-if="data.lastRun" :to="`/activity/${data.lastRun.id}`" class="hover:underline">
                <UiPill :tone="data.lastRun.status === 'succeeded' ? 'ok' : data.lastRun.status === 'running' ? 'accent' : 'danger'">{{ humanize(data.lastRun.status) }}</UiPill>
                <span class="ml-2 text-ink-2">{{ data.lastRun.status === "running" ? `stage: ${data.lastRun.stage}` : dateTime(data.lastRun.finishedAt ?? data.lastRun.createdAt) }}</span>
              </RouterLink>
              <span v-else class="text-ink-3">none yet</span>
            </dd>
            <dt class="text-ink-3">Next run</dt>
            <dd class="text-ink-2">{{ data.nextScheduledRun ? `${dateTime(data.nextScheduledRun)} (${relative(data.nextScheduledRun)})` : "no schedule enabled" }}</dd>
          </dl>
        </section>

        <section class="card p-5" aria-labelledby="funnel-h">
          <div class="flex items-baseline justify-between">
            <h2 id="funnel-h" class="text-[15px] font-semibold">Screening funnel</h2>
            <span class="text-[12px] text-ink-3">last 7 days</span>
          </div>
          <ul class="mt-4 space-y-2.5">
            <li v-for="row in funnel" :key="row.label" class="grid grid-cols-[88px_minmax(0,1fr)_44px] items-center gap-3 text-[12.5px]">
              <span class="text-ink-2">{{ row.label }}</span>
              <span class="h-2 rounded-full bg-surface-2"><span class="block h-2 rounded-full bg-ink" :style="{ width: `${Math.max(row.value ? 2 : 0, row.pct)}%` }" /></span>
              <span class="num text-right text-ink">{{ count(row.value) }}</span>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <section class="mt-6" aria-labelledby="top-h">
      <div class="mb-3 flex items-baseline justify-between">
        <h2 id="top-h" class="text-[15px] font-semibold">Top of the shortlist</h2>
        <RouterLink to="/shortlist" class="text-[13px] text-accent hover:underline">All shortlisted →</RouterLink>
      </div>
      <EmptyState v-if="!data.topShortlist.length" title="Nothing shortlisted yet" body="Roles appear here after the eligibility auditor confirms you qualify and they clear your pay, location and interaction-load rules. An empty list is an honest result, not a fault." />
      <div v-else class="card divide-y divide-line">
        <RouterLink v-for="job in data.topShortlist" :key="job.id" :to="`/jobs/${job.id}`" class="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
          <TierBadge :tier="job.tier" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-[14px] font-medium">{{ job.title }}</p>
            <p class="truncate text-[12.5px] text-ink-3">{{ job.employer }} · {{ where(job) }}<span v-if="job.salaryLabel"> · {{ job.salaryLabel }}</span></p>
          </div>
          <div class="hidden shrink-0 items-center gap-1.5 sm:flex">
            <UiPill :tone="job.evaluation.healthBenefits === 'confirmed' ? 'ok' : 'neutral'">medical {{ job.evaluation.healthBenefits.replace('_', ' ') }}</UiPill>
            <UiPill>{{ CATEGORY_LABEL[job.categoryKey ?? ""] ?? "—" }}</UiPill>
          </div>
        </RouterLink>
      </div>
    </section>

    <section v-if="data.recentFailures.length" class="mt-6" aria-labelledby="fail-h">
      <h2 id="fail-h" class="mb-3 text-[15px] font-semibold">Recent failures</h2>
      <ul class="card divide-y divide-line text-[13px]">
        <li v-for="f in data.recentFailures" :key="f.taskId" class="px-4 py-2.5">
          <span class="font-medium">{{ humanize(f.kind) }}</span>
          <span class="ml-2 text-ink-3">{{ dateTime(f.at) }}</span>
          <p class="mt-0.5 line-clamp-2 text-ink-2">{{ f.error }}</p>
        </li>
      </ul>
    </section>
  </template>
</template>
