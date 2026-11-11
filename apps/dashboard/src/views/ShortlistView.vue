<script setup lang="ts">
import type { ShortlistItemDto } from "@ra/shared/api-types";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import TierBadge from "../components/TierBadge.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { CATEGORY_LABEL, humanize, where } from "../lib/format";
import { useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<{ items: ShortlistItemDto[] }>("/shortlist"), { refreshMs: 60_000 });
const benefitTone = (v: string) => (v === "confirmed" ? "ok" : v === "no" ? "danger" : "neutral");
const loadTone = (v: string) => (v === "low" ? "ok" : v === "high" ? "warn" : "neutral");
</script>

<template>
  <PageHeader title="Shortlist" subtitle="Roles the eligibility auditor confirmed you qualify for, after your floors and interaction-load rules were applied. Ordered by tier: stability and medical first, prestige last." />
  <ErrorBanner :message="error" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="5" />
  <EmptyState v-else-if="!data?.items.length" title="Nothing on the shortlist" body="A short honest list is a good result. Roles land here only when the audit finds real, evidence-backed qualifications and nothing in your rules excludes them." />
  <div v-else class="grid gap-4 lg:grid-cols-2">
    <RouterLink v-for="job in data.items" :key="job.id" :to="`/jobs/${job.id}`" class="card flex flex-col p-5 transition-colors hover:border-line-strong">
      <div class="flex items-start gap-3">
        <TierBadge :tier="job.tier" />
        <div class="min-w-0 flex-1">
          <p class="text-[15px] leading-snug font-semibold">{{ job.title }}</p>
          <p class="mt-0.5 text-[13px] text-ink-3">{{ job.employer }} · {{ where(job) }}</p>
        </div>
        <span class="num shrink-0 text-[13px] text-ink-2" title="Requirement coverage">{{ job.evaluation.fitScore }}</span>
      </div>
      <p class="mt-3 line-clamp-3 text-[13.5px] leading-relaxed text-ink-2">{{ job.evaluation.summary }}</p>
      <div class="mt-auto flex flex-wrap gap-1.5 pt-4">
        <UiPill v-if="job.salaryLabel" mono>{{ job.salaryLabel }}</UiPill>
        <UiPill :tone="benefitTone(job.evaluation.healthBenefits)">medical: {{ humanize(job.evaluation.healthBenefits) }}</UiPill>
        <UiPill :tone="loadTone(job.evaluation.interactionLoad)">interaction: {{ job.evaluation.interactionLoad.replace('_', ' ') }}</UiPill>
        <UiPill>{{ CATEGORY_LABEL[job.categoryKey ?? ""] ?? "—" }}</UiPill>
        <UiPill v-if="job.evaluation.missingInfoCount" tone="warn">{{ job.evaluation.missingInfoCount }} to verify</UiPill>
        <UiPill v-if="job.applicationStatus" tone="accent">{{ humanize(job.applicationStatus) }}</UiPill>
      </div>
    </RouterLink>
  </div>
</template>
