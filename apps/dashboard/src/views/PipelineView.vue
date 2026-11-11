<script setup lang="ts">
import type { PipelineDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import PipelineCard from "../components/PipelineCard.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { api } from "../lib/api";
import { count } from "../lib/format";
import { useAsync } from "../lib/use-async";

const includeTests = ref(false);
const { data, error, loading, reload } = useAsync(
  () => api.get<PipelineDto>(`/pipeline${includeTests.value ? "?includeTests=true" : ""}`),
  { refreshMs: 30_000 },
);
watch(includeTests, () => reload());

const columns = computed(() => data.value?.columns ?? []);
const total = computed(() => columns.value.reduce((n, c) => n + c.applications.length, 0));
// On a phone the columns that ask something of Walid start open.
const OPEN_ON_MOBILE = ["blocked", "ready"];
// Columns that hold several statuses show each card's own status.
const MIXED = ["documents", "ready_docs", "blocked", "ready", "submitted", "closed"];
</script>

<template>
  <PageHeader title="Pipeline" subtitle="Every application from qualification to outcome. Agents prepare; you submit. Open a card for documents, the form plan and the full history.">
    <label class="flex items-center gap-2 text-[13px] text-ink-2">
      <input v-model="includeTests" type="checkbox" class="h-4 w-4 accent-[var(--accent)]" />
      Include test fixtures
    </label>
  </PageHeader>
  <ErrorBanner :message="error" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="4" />
  <EmptyState
    v-else-if="data && !total"
    title="No applications yet"
    body="Roles that clear the qualification threshold enter the line automatically after the next discovery run. Nothing is ever submitted for you."
  >
    <RouterLink to="/discovery" class="btn">Go to discovery</RouterLink>
  </EmptyState>

  <template v-else-if="data">
    <!-- Desktop: a horizontal board that scrolls inside itself, never the page. -->
    <div class="hidden lg:block">
      <div class="-mx-1 overflow-x-auto overscroll-x-contain px-1 pb-3" role="region" aria-label="Application board" tabindex="0">
        <div class="flex items-start gap-3">
          <section v-for="col in columns" :key="col.key" class="flex w-[272px] shrink-0 flex-col rounded-[10px] bg-surface-2 p-2" :aria-labelledby="`col-${col.key}`">
            <h2 :id="`col-${col.key}`" class="mb-2 flex items-center justify-between px-1.5 pt-1">
              <span class="label" :class="col.key === 'blocked' && col.applications.length ? 'text-danger' : ''">{{ col.label }}</span>
              <span class="num text-[12px] text-ink-3">{{ count(col.applications.length) }}</span>
            </h2>
            <ul class="space-y-2">
              <li v-for="app in col.applications" :key="app.id"><PipelineCard :app="app" :show-status="MIXED.includes(col.key)" /></li>
            </ul>
            <p v-if="!col.applications.length" class="rounded-lg border border-dashed border-line-strong px-3 py-4 text-center text-[12px] text-ink-3">Empty</p>
          </section>
        </div>
      </div>
    </div>

    <!-- Mobile and tablet: one collapsible section per column. -->
    <div class="space-y-2 lg:hidden">
      <details v-for="col in columns" :key="col.key" class="card group" :open="OPEN_ON_MOBILE.includes(col.key) && col.applications.length > 0">
        <summary class="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span class="text-[14px] font-medium" :class="col.key === 'blocked' && col.applications.length ? 'text-danger' : 'text-ink'">{{ col.label }}</span>
          <span class="flex items-center gap-2">
            <span class="num rounded bg-surface-2 px-1.5 text-[12px] text-ink-2">{{ count(col.applications.length) }}</span>
            <span class="text-[12px] text-ink-3 group-open:hidden">Show</span>
            <span class="hidden text-[12px] text-ink-3 group-open:inline">Hide</span>
          </span>
        </summary>
        <div class="border-t border-line p-3">
          <ul v-if="col.applications.length" class="space-y-2">
            <li v-for="app in col.applications" :key="app.id"><PipelineCard :app="app" :show-status="MIXED.includes(col.key)" /></li>
          </ul>
          <p v-else class="py-2 text-center text-[12.5px] text-ink-3">Nothing here.</p>
        </div>
      </details>
    </div>
  </template>
</template>
