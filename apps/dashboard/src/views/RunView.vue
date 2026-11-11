<script setup lang="ts">
import type { ExecutionDto, TaskDto, WorkflowRunDto } from "@ra/shared/api-types";
import { computed } from "vue";
import { useRoute } from "vue-router";
import ErrorBanner from "../components/ErrorBanner.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, duration, humanize, tokens } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const route = useRoute();
const id = computed(() => String(route.params.runId));
const { data, error, loading, reload } = useAsync(
  () => api.get<{ run: WorkflowRunDto; tasks: TaskDto[]; executions: ExecutionDto[] }>(`/workflow-runs/${id.value}`),
  { refreshMs: 8_000 },
);
const action = useAction();

const STAGES = ["discovery", "triage", "evaluation", "report", "done"] as const;
const stageIndex = computed(() => (data.value ? STAGES.indexOf(data.value.run.stage as (typeof STAGES)[number]) : -1));
const shortId = (s: string) => s.slice(0, 8);
const taskTone = (s: string) => (s === "succeeded" ? "ok" : s === "leased" || s === "queued" ? "accent" : s === "deferred" ? "warn" : s === "cancelled" ? "neutral" : "danger");

function summary(task: TaskDto): string {
  const o = task.outputSummary as Record<string, unknown> | null;
  if (!o) return "";
  if (task.kind === "discovery_fetch") return `${o.postingsFetched} postings · ${o.newJobs} new · ${o.newEligible} to screen`;
  if (task.kind === "recruiter_triage") return `${o.triaged} triaged · ${o.advanced} advanced`;
  if (task.kind === "eligibility_evaluation") return `${o.evaluated} audited · ${o.shortlisted} shortlisted`;
  if (task.kind === "daily_report") return String(o.headline ?? "");
  return "";
}

async function retry(task: TaskDto) {
  await action.run(() => api.post(`/tasks/${task.id}/retry`));
  await reload(true);
}
async function cancel(task: TaskDto) {
  await action.run(() => api.post(`/tasks/${task.id}/cancel`));
  await reload(true);
}
</script>

<template>
  <RouterLink to="/activity" class="text-[13px] text-ink-3 hover:text-ink">← Activity</RouterLink>
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" class="mt-4" />
  <template v-else-if="data">
    <header class="mt-3 mb-6">
      <h1 class="text-[22px] font-semibold tracking-[-0.02em]">Run {{ shortId(data.run.id) }}</h1>
      <p class="mt-1 text-[13.5px] text-ink-3">{{ humanize(data.run.trigger) }} · started {{ dateTime(data.run.createdAt) }}<span v-if="data.run.finishedAt"> · finished {{ dateTime(data.run.finishedAt) }}</span></p>
      <ol class="mt-4 grid grid-cols-5 gap-1" aria-label="Stages">
        <li v-for="(stage, i) in STAGES" :key="stage" class="min-w-0">
          <span class="block h-1.5 rounded-full" :class="i < stageIndex || data.run.stage === 'done' ? 'bg-ink' : i === stageIndex ? 'bg-accent' : 'bg-surface-3'" />
          <span class="mt-1.5 block truncate text-[11.5px]" :class="i === stageIndex ? 'font-semibold text-ink' : 'text-ink-3'">{{ humanize(stage) }}</span>
        </li>
      </ol>
      <p v-if="data.run.error" class="mt-3 text-[13px] text-danger">{{ data.run.error }}</p>
      <ul v-if="data.run.notes.length" class="mt-3 list-disc space-y-0.5 pl-4 text-[13px] text-ink-2"><li v-for="n in data.run.notes" :key="n">{{ n }}</li></ul>
    </header>

    <section aria-labelledby="tasks-h">
      <h2 id="tasks-h" class="mb-3 text-[15px] font-semibold">Tasks</h2>
      <div class="card overflow-x-auto">
        <table class="table">
          <thead><tr><th>Task</th><th>Agent</th><th>Status</th><th class="text-right">Attempts</th><th>Depends on</th><th>Result</th><th></th></tr></thead>
          <tbody>
            <tr v-for="t in data.tasks" :key="t.id">
              <td class="whitespace-nowrap"><span class="num text-ink-3">{{ shortId(t.id) }}</span> {{ humanize(t.kind) }}</td>
              <td class="text-ink-2">{{ t.agentKey ?? "worker" }}</td>
              <td>
                <UiPill :tone="taskTone(t.status)">{{ humanize(t.status) }}</UiPill>
                <p v-if="t.status === 'deferred'" class="mt-1 text-[12px] text-ink-3">resumes {{ dateTime(t.notBefore) }}</p>
              </td>
              <td class="num text-right">{{ t.attempts }}/{{ t.maxAttempts }}</td>
              <td class="num text-[12px] text-ink-3">{{ t.dependsOn.length ? t.dependsOn.map(shortId).join(", ") : "—" }}</td>
              <td class="max-w-[360px] text-[12.5px] text-ink-2">
                <span>{{ summary(t) }}</span>
                <p v-if="t.lastError" class="mt-0.5 line-clamp-2 text-danger" :title="t.lastError">{{ t.lastError }}</p>
              </td>
              <td class="whitespace-nowrap text-right">
                <button v-if="t.status === 'failed' || t.status === 'cancelled'" class="btn h-7 px-2 text-[12px]" type="button" :disabled="action.pending.value || data.run.status !== 'running'" @click="retry(t)">Retry</button>
                <button v-if="t.status === 'queued' || t.status === 'deferred'" class="btn btn-quiet h-7 px-2 text-[12px]" type="button" :disabled="action.pending.value" @click="cancel(t)">Cancel</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="mt-8" aria-labelledby="att-h">
      <h2 id="att-h" class="mb-3 text-[15px] font-semibold">Attempts</h2>
      <div class="card overflow-x-auto">
        <table class="table">
          <thead><tr><th>Started</th><th>Task</th><th>Executor</th><th>Status</th><th>Requested → used</th><th>Auth</th><th class="text-right">Turns</th><th class="text-right">Tokens</th><th class="text-right">Time</th></tr></thead>
          <tbody>
            <tr v-for="x in data.executions" :key="x.id">
              <td class="whitespace-nowrap">{{ dateTime(x.startedAt) }}</td>
              <td class="num text-ink-3">{{ shortId(x.taskId) }} #{{ x.attempt }}</td>
              <td>{{ x.agentName ?? "deterministic" }}</td>
              <td><UiPill :tone="x.status === 'succeeded' ? 'ok' : x.status === 'running' ? 'accent' : 'danger'">{{ humanize(x.status) }}</UiPill><p v-if="x.errorMessage" class="mt-1 max-w-[280px] truncate text-[12px] text-ink-3" :title="x.errorMessage">{{ x.errorMessage }}</p></td>
              <td class="num text-[12px] text-ink-2">{{ x.modelRequested ?? "—" }} → {{ x.modelsUsed.join(", ") || "—" }}</td>
              <td class="text-[12px] text-ink-2">{{ x.authSource ?? "—" }}</td>
              <td class="num text-right">{{ x.numTurns ?? "—" }}</td>
              <td class="num text-right">{{ tokens(x.inputTokens) }} / {{ tokens(x.outputTokens) }}</td>
              <td class="num text-right">{{ duration(x.durationMs) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </template>
</template>
