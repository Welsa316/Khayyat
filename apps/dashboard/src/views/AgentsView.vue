<script setup lang="ts">
import type { AgentDto, FlagsDto } from "@ra/shared/api-types";
import { computed, reactive } from "vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, duration, humanize, relative } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<{ items: AgentDto[] }>("/agents"));
const flags = useAsync(() => api.get<{ flags: FlagsDto }>("/settings"));
const action = useAction();
const drafts = reactive<Record<string, Partial<AgentDto>>>({});
const open = reactive<Record<string, boolean>>({});

const GROUP_ORDER = ["orchestrator", "recruiters", "screening", "documents", "applications", "communications", "intelligence"];
const groups = computed(() =>
  GROUP_ORDER.map((g) => ({ group: g, agents: (data.value?.items ?? []).filter((a) => a.group === g) })).filter((g) => g.agents.length),
);

function draft(agent: AgentDto) {
  drafts[agent.key] ??= { model: agent.model, fallbackModel: agent.fallbackModel, effort: agent.effort, maxConcurrency: agent.maxConcurrency, timeoutSeconds: agent.timeoutSeconds, maxTurns: agent.maxTurns, dailyRunLimit: agent.dailyRunLimit };
  return drafts[agent.key]!;
}

function dirty(agent: AgentDto) {
  const d = drafts[agent.key];
  if (!d) return false;
  return (["model", "fallbackModel", "effort", "maxConcurrency", "timeoutSeconds", "maxTurns", "dailyRunLimit"] as const).some((k) => (d[k] ?? null) !== (agent[k] ?? null));
}

async function save(agent: AgentDto) {
  const d = drafts[agent.key]!;
  await action.run(() =>
    api.patch(`/agents/${agent.key}`, {
      model: d.model,
      fallbackModel: d.fallbackModel || null,
      effort: d.effort || null,
      maxConcurrency: Number(d.maxConcurrency),
      timeoutSeconds: Number(d.timeoutSeconds),
      maxTurns: Number(d.maxTurns),
      dailyRunLimit: Number(d.dailyRunLimit),
    }),
  );
  delete drafts[agent.key];
  await reload(true);
}

const usesFable = (model: string | null | undefined) => Boolean(model && model.toLowerCase().includes("fable"));
/** Which of this agent's models would not run unattended while the Fable flag is off. */
function fableWarning(agent: AgentDto): string | null {
  if (flags.data.value?.flags.allow_fable_unattended !== false) return null;
  const main = usesFable(agent.model);
  const escalation = usesFable(agent.escalationModel);
  if (!main && !escalation) return null;
  const which = main && escalation ? "Its model and escalation model use" : main ? "Its model uses" : "Its escalation model uses";
  return `${which} Fable, and unattended Fable runs are turned off in Settings. Scheduled tasks for this agent will not run on that model until you allow it.`;
}

async function toggle(agent: AgentDto) {
  await action.run(() => api.patch(`/agents/${agent.key}`, { enabled: !agent.enabled }));
  await reload(true);
}
</script>

<template>
  <PageHeader title="Team" subtitle="Each specialist has its own model, limits, tools, permissions and evaluation criteria. Coordination itself is deterministic code; models are used only for judgment. Changes apply to the next task claimed." />
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" />
  <div v-else class="space-y-8">
    <section v-for="g in groups" :key="g.group" :aria-label="humanize(g.group)">
      <h2 class="label mb-3">{{ humanize(g.group) }}</h2>
      <div class="grid gap-4 xl:grid-cols-2">
        <article v-for="agent in g.agents" :key="agent.key" class="card p-5" :class="agent.phase > 1 ? 'opacity-80' : ''">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 class="text-[15px] font-semibold">{{ agent.displayName }}</h3>
              <p class="mt-1 text-[13px] leading-relaxed text-ink-3">{{ agent.description }}</p>
            </div>
            <div class="flex shrink-0 flex-col items-end gap-1.5">
              <UiPill v-if="agent.phase > 1">Phase {{ agent.phase }}</UiPill>
              <button
                v-else
                type="button"
                role="switch"
                :aria-checked="agent.enabled"
                :aria-label="`${agent.displayName} enabled`"
                class="relative h-5 w-9 rounded-full transition-colors"
                :class="agent.enabled ? 'bg-ok' : 'bg-surface-3'"
                :disabled="action.pending.value"
                @click="toggle(agent)"
              ><span class="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-surface transition-transform" :class="agent.enabled ? 'translate-x-4' : ''" /></button>
            </div>
          </div>

          <p class="mt-3 text-[12.5px] text-ink-3">
            {{ agent.taskKind ? `Runs “${humanize(agent.taskKind)}” tasks` : "No task type until Phase 2" }}
            · {{ agent.runsToday }} run{{ agent.runsToday === 1 ? "" : "s" }} today
            <span v-if="agent.lastRunAt"> · last {{ dateTime(agent.lastRunAt) }} ({{ agent.lastRunStatus }})</span>
          </p>

          <div v-if="fableWarning(agent)" class="mt-3 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[12.5px] leading-relaxed text-warn" role="note">
            {{ fableWarning(agent) }} <RouterLink to="/settings" class="font-medium underline">Settings</RouterLink>
          </div>

          <dl class="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[12.5px] sm:grid-cols-4">
            <div class="col-span-2 min-w-0 sm:col-span-4">
              <dt class="label">Current task</dt>
              <dd class="mt-0.5 text-ink-2">
                <template v-if="agent.currentTask">
                  {{ humanize(agent.currentTask.kind) }}<span v-if="agent.currentTask.model" class="num"> · {{ agent.currentTask.model }}</span><span v-if="agent.currentTask.startedAt"> · started {{ relative(agent.currentTask.startedAt) }}</span>
                  <RouterLink v-if="agent.currentTask.applicationId" :to="`/applications/${agent.currentTask.applicationId}`" class="ml-1 text-accent hover:underline">application</RouterLink>
                </template>
                <span v-else class="text-ink-3">Idle</span>
              </dd>
            </div>
            <div><dt class="label">Avg runtime, 7d</dt><dd class="num mt-0.5 text-ink">{{ agent.avgDurationMs7d == null ? "No runs" : duration(agent.avgDurationMs7d) }}</dd></div>
            <div><dt class="label">Failures, 7d</dt><dd class="num mt-0.5" :class="agent.failures7d ? 'text-danger' : 'text-ink'">{{ agent.failures7d }}</dd></div>
            <div><dt class="label">Interrupted, 7d</dt><dd class="num mt-0.5 text-ink">{{ agent.interruptions7d }}</dd></div>
            <div class="col-span-2 min-w-0"><dt class="label">Escalation model</dt><dd class="num mt-0.5 truncate text-ink">{{ agent.escalationModel ?? "None" }}</dd></div>
            <div v-if="agent.lastError" class="col-span-2 min-w-0 sm:col-span-4">
              <dt class="label">Last error, {{ relative(agent.lastError.at) }}</dt>
              <dd class="mt-0.5 line-clamp-3 break-words text-danger" :title="agent.lastError.message">{{ agent.lastError.message }}</dd>
            </div>
          </dl>

          <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label class="block"><span class="label">Model</span><input v-model="draft(agent).model" class="field mt-1 w-full num" list="model-aliases" :disabled="agent.phase > 1" /></label>
            <label class="block"><span class="label">Fallback</span><input v-model="draft(agent).fallbackModel" class="field mt-1 w-full num" list="model-aliases" placeholder="none" :disabled="agent.phase > 1" /></label>
            <label class="block"><span class="label">Effort</span>
              <select v-model="draft(agent).effort" class="field mt-1 w-full" :disabled="agent.phase > 1">
                <option :value="null">default</option>
                <option v-for="e in ['low', 'medium', 'high', 'xhigh', 'max']" :key="e" :value="e">{{ e }}</option>
              </select>
            </label>
            <label class="block"><span class="label">Daily runs</span><input v-model.number="draft(agent).dailyRunLimit" class="field mt-1 w-full num" type="number" min="0" max="500" :disabled="agent.phase > 1" /></label>
            <label class="block"><span class="label">Concurrency</span><input v-model.number="draft(agent).maxConcurrency" class="field mt-1 w-full num" type="number" min="1" max="8" :disabled="agent.phase > 1" /></label>
            <label class="block"><span class="label">Timeout (s)</span><input v-model.number="draft(agent).timeoutSeconds" class="field mt-1 w-full num" type="number" min="30" max="3600" :disabled="agent.phase > 1" /></label>
            <label class="block"><span class="label">Max turns</span><input v-model.number="draft(agent).maxTurns" class="field mt-1 w-full num" type="number" min="1" max="50" :disabled="agent.phase > 1" /></label>
            <div class="flex items-end"><button class="btn btn-primary w-full justify-center" type="button" :disabled="!dirty(agent) || action.pending.value" @click="save(agent)">Save</button></div>
          </div>

          <button type="button" class="mt-4 text-[12.5px] font-medium text-accent hover:underline" :aria-expanded="!!open[agent.key]" @click="open[agent.key] = !open[agent.key]">
            {{ open[agent.key] ? "Hide" : "Show" }} tools, permissions and evaluation criteria
          </button>
          <div v-if="open[agent.key]" class="mt-3 grid gap-4 text-[12.5px] sm:grid-cols-2">
            <div>
              <p class="label">Tools</p>
              <p class="mt-1 text-ink-2">{{ agent.tools.length ? agent.tools.join(", ") : "None. Pure reasoning over supplied input." }}</p>
              <p class="label mt-3">Allowed</p>
              <ul class="mt-1 list-disc pl-4 text-ink-2"><li v-for="p in agent.permissions.allowed" :key="p">{{ p }}</li></ul>
            </div>
            <div>
              <p class="label">Never permitted</p>
              <ul class="mt-1 list-disc pl-4 text-ink-2"><li v-for="p in agent.permissions.forbidden" :key="p">{{ p }}</li></ul>
            </div>
            <div class="sm:col-span-2">
              <p class="label">Evaluation criteria</p>
              <ul class="mt-1 list-disc pl-4 text-ink-2"><li v-for="c in agent.evaluationCriteria" :key="c">{{ c }}</li></ul>
            </div>
          </div>
        </article>
      </div>
    </section>
  </div>
  <datalist id="model-aliases"><option value="fable" /><option value="opus" /><option value="sonnet" /><option value="haiku" /></datalist>
</template>
