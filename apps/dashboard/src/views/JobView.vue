<script setup lang="ts">
import type { JobDetailDto } from "@ra/shared/api-types";
import { computed, ref } from "vue";
import { useRoute } from "vue-router";
import ErrorBanner from "../components/ErrorBanner.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import TierBadge from "../components/TierBadge.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { CATEGORY_LABEL, dateOnly, dateTime, humanize, where } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const route = useRoute();
const id = computed(() => String(route.params.id));
const { data: job, error, loading, reload } = useAsync(() => api.get<JobDetailDto>(`/jobs/${id.value}`));
const action = useAction();
const showDescription = ref(false);

const FINDING_GROUPS = [
  { kind: "hard_disqualifier", label: "Hard disqualifiers", tone: "danger" },
  { kind: "confirmed_qualification", label: "Confirmed qualifications", tone: "ok" },
  { kind: "transferable_qualification", label: "Transferable", tone: "accent" },
  { kind: "gap", label: "Gaps", tone: "warn" },
  { kind: "missing_information", label: "Missing information — research before applying", tone: "warn" },
  { kind: "preferred_met", label: "Preferred — met", tone: "neutral" },
  { kind: "preferred_missing", label: "Preferred — not met", tone: "neutral" },
] as const;

const findings = computed(() =>
  FINDING_GROUPS.map((g) => ({ ...g, items: job.value?.evaluation?.findings.filter((f) => f.kind === g.kind) ?? [] })).filter((g) => g.items.length),
);

async function dismiss() {
  await action.run(() => api.post(`/jobs/${id.value}/dismiss`, { reason: "Dismissed from dashboard" }));
  await reload(true);
}
async function restore() {
  await action.run(() => api.post(`/jobs/${id.value}/restore`));
  await reload(true);
}
async function track() {
  await action.run(() => api.post("/applications", { jobId: id.value }));
  await reload(true);
}
</script>

<template>
  <RouterLink to="/discovery" class="text-[13px] text-ink-3 hover:text-ink">← Discovery</RouterLink>
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !job" :rows="6" class="mt-4" />

  <template v-else-if="job">
    <header class="mt-3 mb-6 flex flex-wrap items-start justify-between gap-4">
      <div class="flex min-w-0 items-start gap-3">
        <TierBadge :tier="job.tier" class="mt-1" />
        <div class="min-w-0">
          <h1 class="text-[22px] leading-tight font-semibold tracking-[-0.02em] sm:text-[26px]">{{ job.title }}</h1>
          <p class="mt-1 text-[14px] text-ink-2">{{ job.employer }} · {{ where(job) }}</p>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <UiPill>{{ CATEGORY_LABEL[job.categoryKey ?? ""] ?? "Uncategorized" }}</UiPill>
            <UiPill :tone="job.pipelineStatus === 'shortlisted' ? 'ok' : 'neutral'">{{ humanize(job.pipelineStatus) }}</UiPill>
            <UiPill v-if="!job.isActive" tone="danger">posting closed</UiPill>
            <UiPill v-if="job.salaryLabel" mono>{{ job.salaryLabel }}</UiPill>
            <UiPill>{{ humanize(job.employmentType) }}</UiPill>
          </div>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <a v-if="job.sourceUrl" :href="job.sourceUrl" target="_blank" rel="noopener noreferrer" class="btn">Open posting ↗</a>
        <button v-if="!job.application && job.pipelineStatus === 'shortlisted'" class="btn btn-primary" type="button" :disabled="action.pending.value" @click="track">Track application</button>
        <button v-if="job.pipelineStatus !== 'dismissed'" class="btn btn-quiet" type="button" :disabled="action.pending.value" @click="dismiss">Dismiss</button>
        <button v-else class="btn" type="button" :disabled="action.pending.value" @click="restore">Restore</button>
      </div>
    </header>

    <div class="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div class="space-y-6">
        <section v-if="job.evaluation" class="card p-5" aria-labelledby="eval-h">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="eval-h" class="text-[15px] font-semibold">Eligibility audit</h2>
            <span class="text-[12px] text-ink-3">{{ dateTime(job.evaluation.createdAt) }} · rubric {{ job.evaluation.rubricVersion }}</span>
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <UiPill :tone="job.evaluation.verdict === 'qualified' ? 'ok' : job.evaluation.verdict === 'stretch' ? 'accent' : 'warn'">{{ humanize(job.evaluation.verdict) }}</UiPill>
            <span class="num text-[13px] text-ink-2">fit {{ job.evaluation.fitScore }}/100</span>
            <span v-if="job.evaluation.modelVerdict !== job.evaluation.verdict" class="text-[12.5px] text-ink-3">model said “{{ job.evaluation.modelVerdict }}”</span>
          </div>
          <p class="mt-3 text-[14px] leading-relaxed text-ink">{{ job.evaluation.summary }}</p>
          <div v-if="job.evaluation.guardAdjustments.length" class="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-ink-2">
            <p class="font-medium text-ink">Your rules adjusted this verdict</p>
            <ul class="mt-1 list-disc pl-4"><li v-for="a in job.evaluation.guardAdjustments" :key="a">{{ a }}</li></ul>
          </div>
          <dl class="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[13px] sm:grid-cols-3">
            <div><dt class="label">Health benefits</dt><dd class="mt-1">{{ humanize(job.evaluation.healthBenefits) }}</dd></div>
            <div><dt class="label">Interaction load</dt><dd class="mt-1">{{ humanize(job.evaluation.interactionLoad) }}</dd></div>
            <div><dt class="label">Stability</dt><dd class="mt-1">{{ humanize(job.evaluation.stability) }}</dd></div>
            <div><dt class="label">Location</dt><dd class="mt-1">{{ humanize(job.evaluation.locationEligibility) }}</dd></div>
            <div><dt class="label">Compensation</dt><dd class="mt-1">{{ humanize(job.evaluation.compensationAssessment) }}</dd></div>
            <div><dt class="label">Master resume</dt><dd class="mt-1 truncate">{{ job.evaluation.recommendedMasterResume ?? "—" }}</dd></div>
          </dl>
          <div v-for="group in findings" :key="group.kind" class="mt-5">
            <h3 class="label">{{ group.label }}</h3>
            <ul class="mt-2 space-y-2">
              <li v-for="(f, i) in group.items" :key="i" class="rounded-lg border border-line px-3 py-2">
                <p class="text-[13.5px] font-medium">{{ f.requirement }}</p>
                <p v-if="f.evidence" class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">{{ f.evidence }}</p>
              </li>
            </ul>
          </div>
        </section>
        <section v-else class="card p-5 text-[13px] text-ink-3">
          {{ job.pipelineStatus === "prescreen_rejected" ? "Filtered out before any model saw it:" : job.pipelineStatus === "triage_rejected" ? "The recruiter agent rejected this role at triage." : "Not audited yet — it is queued for the next run's screening budget." }}
          <ul v-if="job.pipelineStatus === 'prescreen_rejected'" class="mt-2 list-disc pl-4 text-ink-2"><li v-for="r in job.prescreenReasons" :key="r">{{ r }}</li></ul>
        </section>

        <section class="card p-5" aria-labelledby="desc-h">
          <div class="flex items-center justify-between">
            <h2 id="desc-h" class="text-[15px] font-semibold">Posting</h2>
            <button class="btn btn-quiet" type="button" :aria-expanded="showDescription" @click="showDescription = !showDescription">{{ showDescription ? "Collapse" : "Show full text" }}</button>
          </div>
          <p class="mt-3 text-[13.5px] leading-relaxed whitespace-pre-line text-ink-2" :class="showDescription ? '' : 'line-clamp-6'">{{ job.description || "No description captured." }}</p>
        </section>
      </div>

      <aside class="space-y-6">
        <section v-if="job.triage" class="card p-5" aria-labelledby="triage-h">
          <h2 id="triage-h" class="text-[15px] font-semibold">Recruiter triage</h2>
          <p class="mt-1 text-[12px] text-ink-3">{{ job.triage.agent }} · {{ dateTime(job.triage.createdAt) }}</p>
          <p class="mt-3 text-[13.5px]"><UiPill :tone="job.triage.decision === 'advance' ? 'ok' : 'neutral'">{{ job.triage.decision }}</UiPill> <span class="ml-1 text-ink-2">{{ job.triage.reason }}</span></p>
        </section>
        <section v-for="[kind, label] in ([['required', 'Required'], ['preferred', 'Preferred'], ['knockout', 'Knockouts'], ['benefit', 'Benefits mentioned']] as const)" v-show="job.requirements[kind].length" :key="kind" class="card p-5">
          <h2 class="label">{{ label }}</h2>
          <ul class="mt-2 list-disc space-y-1 pl-4 text-[13px] text-ink-2"><li v-for="r in job.requirements[kind]" :key="r">{{ r }}</li></ul>
        </section>
        <section class="card p-5">
          <h2 class="label">Sources</h2>
          <ul class="mt-2 space-y-2 text-[13px]">
            <li v-for="p in job.postings" :key="p.url">
              <a :href="p.url" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">{{ p.source }} ({{ p.adapter }})</a>
              <p class="text-[12px] text-ink-3">first seen {{ dateOnly(p.firstSeenAt) }} · last seen {{ dateOnly(p.lastSeenAt) }}{{ p.isActive ? "" : " · closed" }}</p>
            </li>
          </ul>
        </section>
        <section v-if="job.application" class="card p-5">
          <h2 class="label">Application</h2>
          <p class="mt-2 text-[13.5px]"><UiPill tone="accent">{{ humanize(job.application.status) }}</UiPill> <RouterLink to="/pipeline" class="ml-2 text-accent hover:underline">Pipeline →</RouterLink></p>
        </section>
      </aside>
    </div>
  </template>
</template>
