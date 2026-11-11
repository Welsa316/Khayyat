<script setup lang="ts">
import type { ExecutionDto, WorkflowRunDto } from "@ra/shared/api-types";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, duration, humanize, tokens } from "../lib/format";
import { useAsync } from "../lib/use-async";

const runs = useAsync(() => api.get<{ items: WorkflowRunDto[] }>("/workflow-runs?limit=25"), { refreshMs: 15_000 });
const executions = useAsync(() => api.get<{ items: ExecutionDto[] }>("/executions?limit=60"), { refreshMs: 15_000 });

const runTone = (s: string) => (s === "succeeded" ? "ok" : s === "running" ? "accent" : s === "partially_failed" ? "warn" : "danger");
const execTone = (s: string) => (s === "succeeded" ? "ok" : s === "running" ? "accent" : s === "released" || s === "usage_limited" ? "neutral" : "danger");
</script>

<template>
  <PageHeader title="Activity" subtitle="Every workflow run and every attempt an agent or the worker made, with the model actually used, the auth source and token counts as reported by Claude Code." />

  <section aria-labelledby="runs-h">
    <h2 id="runs-h" class="mb-3 text-[15px] font-semibold">Workflow runs</h2>
    <ErrorBanner :message="runs.error.value" @retry="runs.reload()" />
    <SkeletonRows v-if="runs.loading.value && !runs.data.value" :rows="3" />
    <EmptyState v-else-if="!runs.data.value?.items.length" title="No runs yet" body="The scheduler starts one every morning; you can also run discovery now from the Overview." />
    <div v-else class="card overflow-x-auto">
      <table class="table">
        <thead><tr><th>Started</th><th>Trigger</th><th>Status</th><th>Stage</th><th>Tasks</th><th class="hidden lg:table-cell">Notes</th></tr></thead>
        <tbody>
          <tr v-for="run in runs.data.value.items" :key="run.id" class="row-link" tabindex="0" @click="$router.push(`/activity/${run.id}`)" @keydown.enter="$router.push(`/activity/${run.id}`)">
            <td class="whitespace-nowrap">{{ dateTime(run.createdAt) }}</td>
            <td class="text-ink-2">{{ run.trigger }}</td>
            <td><UiPill :tone="runTone(run.status)">{{ humanize(run.status) }}</UiPill></td>
            <td class="text-ink-2">{{ run.stage }}</td>
            <td class="num whitespace-nowrap text-ink-2">
              <span v-for="(n, s) in run.taskCounts" :key="s" class="mr-2">{{ n }} {{ s }}</span>
            </td>
            <td class="hidden max-w-[420px] truncate text-[12.5px] text-ink-3 lg:table-cell">{{ run.error ?? run.notes.at(-1) ?? "" }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="mt-8" aria-labelledby="exec-h">
    <h2 id="exec-h" class="mb-3 text-[15px] font-semibold">Execution log</h2>
    <ErrorBanner :message="executions.error.value" @retry="executions.reload()" />
    <SkeletonRows v-if="executions.loading.value && !executions.data.value" :rows="5" />
    <EmptyState v-else-if="!executions.data.value?.items.length" title="No executions yet" />
    <template v-else>
      <div class="card hidden overflow-x-auto md:block">
        <table class="table">
          <thead><tr><th>When</th><th>Who</th><th>Task</th><th>Status</th><th>Model used</th><th>Auth</th><th class="text-right">Tokens in/out</th><th class="text-right">Time</th></tr></thead>
          <tbody>
            <tr v-for="x in executions.data.value.items" :key="x.id" class="row-link" tabindex="0" @click="$router.push(`/activity/${x.workflowRunId}`)" @keydown.enter="$router.push(`/activity/${x.workflowRunId}`)">
              <td class="whitespace-nowrap">{{ dateTime(x.startedAt) }}</td>
              <td>{{ x.agentName ?? "Worker (deterministic)" }}</td>
              <td class="text-ink-2">{{ humanize(x.taskKind) }}<span v-if="x.attempt > 1" class="text-ink-3"> · attempt {{ x.attempt }}</span></td>
              <td>
                <UiPill :tone="execTone(x.status)">{{ humanize(x.status) }}</UiPill>
                <p v-if="x.errorMessage" class="mt-1 max-w-[320px] truncate text-[12px] text-ink-3" :title="x.errorMessage">{{ x.errorMessage }}</p>
              </td>
              <td class="num text-[12px] text-ink-2">{{ x.modelsUsed.join(", ") || x.modelRequested || "—" }}</td>
              <td class="text-[12px] text-ink-2">{{ x.authSource ?? "—" }}</td>
              <td class="num text-right text-ink-2">{{ tokens(x.inputTokens) }} / {{ tokens(x.outputTokens) }}</td>
              <td class="num text-right text-ink-2">{{ duration(x.durationMs) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul class="card divide-y divide-line md:hidden">
        <li v-for="x in executions.data.value.items" :key="x.id" class="px-4 py-3">
          <div class="flex items-center justify-between gap-2">
            <p class="truncate text-[13.5px] font-medium">{{ x.agentName ?? "Worker" }}</p>
            <UiPill :tone="execTone(x.status)">{{ humanize(x.status) }}</UiPill>
          </div>
          <p class="mt-0.5 text-[12.5px] text-ink-3">{{ humanize(x.taskKind) }} · {{ dateTime(x.startedAt) }} · {{ duration(x.durationMs) }}</p>
          <p v-if="x.modelsUsed.length" class="num mt-0.5 text-[12px] text-ink-3">{{ x.modelsUsed.join(", ") }}</p>
          <p v-if="x.errorMessage" class="mt-1 line-clamp-2 text-[12px] text-danger">{{ x.errorMessage }}</p>
        </li>
      </ul>
    </template>
  </section>
</template>
