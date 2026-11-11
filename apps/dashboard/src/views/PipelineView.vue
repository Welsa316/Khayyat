<script setup lang="ts">
import type { ApplicationDto } from "@ra/shared/api-types";
import { computed } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import TierBadge from "../components/TierBadge.vue";
import { api } from "../lib/api";
import { count, dateOnly } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<{ items: ApplicationDto[] }>("/applications"));
const action = useAction();

const COLUMNS = [
  { key: "preparing", label: "Preparing" },
  { key: "ready_for_review", label: "Ready for you" },
  { key: "submitted", label: "Submitted" },
  { key: "interviewing", label: "Interviewing" },
  { key: "offer", label: "Offer" },
  { key: "closed_out", label: "Closed", statuses: ["rejected", "withdrawn", "closed"] },
] as const;

// Allowed moves mirror the API's state machine; "Submitted" is recorded by you after you apply.
const NEXT: Record<string, { to: string; label: string }[]> = {
  preparing: [{ to: "ready_for_review", label: "Mark ready" }, { to: "withdrawn", label: "Withdraw" }],
  ready_for_review: [{ to: "submitted", label: "I submitted it" }, { to: "preparing", label: "Back" }, { to: "withdrawn", label: "Withdraw" }],
  submitted: [{ to: "interviewing", label: "Interviewing" }, { to: "rejected", label: "Rejected" }, { to: "closed", label: "Close" }],
  interviewing: [{ to: "offer", label: "Offer" }, { to: "rejected", label: "Rejected" }, { to: "withdrawn", label: "Withdraw" }],
  offer: [{ to: "closed", label: "Close" }],
};

const columns = computed(() =>
  COLUMNS.map((c) => ({
    ...c,
    items: (data.value?.items ?? []).filter((a) => ("statuses" in c ? (c.statuses as readonly string[]).includes(a.status) : a.status === c.key)),
  })),
);

async function move(app: ApplicationDto, to: string) {
  await action.run(() => api.patch(`/applications/${app.id}`, { status: to }));
  await reload(true);
}
</script>

<template>
  <PageHeader title="Pipeline" subtitle="Applications you are working on. The system never submits anything — you apply, then record it here. Duplicate applications to the same role are blocked by the database." />
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="4" />
  <EmptyState v-else-if="!data?.items.length" title="No applications yet" body="Open a shortlisted role and choose “Track application”. Resume and cover-letter preparation arrive in Phase 2; submission always stays with you.">
    <RouterLink to="/shortlist" class="btn btn-primary">Go to the shortlist</RouterLink>
  </EmptyState>
  <div v-else class="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
    <section v-for="col in columns" :key="col.key" class="min-w-0" :aria-label="col.label">
      <h2 class="mb-2 flex items-center justify-between px-1">
        <span class="label">{{ col.label }}</span>
        <span class="num text-[12px] text-ink-3">{{ count(col.items.length) }}</span>
      </h2>
      <div class="space-y-2">
        <article v-for="app in col.items" :key="app.id" class="card p-3">
          <RouterLink :to="`/jobs/${app.jobId}`" class="flex items-start gap-2 hover:underline">
            <TierBadge :tier="app.tier" />
            <span class="min-w-0">
              <span class="block text-[13px] leading-snug font-medium">{{ app.jobTitle }}</span>
              <span class="block truncate text-[12px] text-ink-3">{{ app.employer }}</span>
            </span>
          </RouterLink>
          <p class="mt-2 text-[11.5px] text-ink-3">{{ app.submittedAt ? `Submitted ${dateOnly(app.submittedAt)}` : `Updated ${dateOnly(app.updatedAt)}` }}</p>
          <div v-if="NEXT[app.status]" class="mt-2 flex flex-wrap gap-1">
            <button v-for="n in NEXT[app.status]" :key="n.to" type="button" class="btn h-7 px-2 text-[12px]" :disabled="action.pending.value" @click="move(app, n.to)">{{ n.label }}</button>
          </div>
        </article>
        <p v-if="!col.items.length" class="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[12px] text-ink-3">Empty</p>
      </div>
    </section>
  </div>
</template>
