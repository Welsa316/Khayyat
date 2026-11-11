<script setup lang="ts">
import type { ScheduleDto, SettingDto, SourceDto } from "@ra/shared/api-types";
import { reactive } from "vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, humanize, relative } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const schedules = useAsync(() => api.get<{ items: ScheduleDto[] }>("/schedules"));
const settings = useAsync(() => api.get<{ items: SettingDto[] }>("/settings"));
const sources = useAsync(() => api.get<{ items: SourceDto[] }>("/sources"));
const action = useAction();

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ZONES = ["America/Chicago", "America/New_York", "America/Denver", "America/Los_Angeles", "UTC"];

interface ScheduleDraft { time: string; days: number[]; timezone: string; raw: string; advanced: boolean }
const sDrafts = reactive<Record<string, ScheduleDraft>>({});

function parseCron(expr: string): { time: string; days: number[] } | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:,[0-6])*)$/.exec(expr.trim());
  if (!m) return null;
  const days = m[3] === "*" ? [0, 1, 2, 3, 4, 5, 6] : m[3]!.split(",").map(Number);
  return { time: `${m[2]!.padStart(2, "0")}:${m[1]!.padStart(2, "0")}`, days };
}

function sDraft(s: ScheduleDto): ScheduleDraft {
  if (!sDrafts[s.id]) {
    const parsed = parseCron(s.cronExpression);
    sDrafts[s.id] = { time: parsed?.time ?? "07:15", days: parsed?.days ?? [0, 1, 2, 3, 4, 5, 6], timezone: s.timezone, raw: s.cronExpression, advanced: !parsed };
  }
  return sDrafts[s.id]!;
}

function cronFrom(d: ScheduleDraft): string {
  if (d.advanced) return d.raw.trim();
  const [h, m] = d.time.split(":").map(Number);
  const days = d.days.length === 7 ? "*" : [...d.days].sort().join(",");
  return `${m} ${h} * * ${days}`;
}

async function saveSchedule(s: ScheduleDto) {
  const d = sDraft(s);
  if (!d.advanced && d.days.length === 0) {
    action.error.value = "Pick at least one day.";
    return;
  }
  await action.run(() => api.patch(`/schedules/${s.id}`, { cronExpression: cronFrom(d), timezone: d.timezone }));
  delete sDrafts[s.id];
  await schedules.reload(true);
}

async function toggleSchedule(s: ScheduleDto) {
  await action.run(() => api.patch(`/schedules/${s.id}`, { enabled: !s.enabled }));
  await schedules.reload(true);
}

const setDrafts = reactive<Record<string, number>>({});
async function saveSettings() {
  if (!Object.keys(setDrafts).length) return;
  await action.run(() => api.patch("/settings", { ...setDrafts }));
  for (const k of Object.keys(setDrafts)) delete setDrafts[k];
  await settings.reload(true);
}

async function toggleSource(s: SourceDto) {
  await action.run(() => api.patch(`/sources/${s.id}`, { enabled: !s.enabled }));
  await sources.reload(true);
}

const newSource = reactive({ adapter: "greenhouse", boardToken: "", displayName: "" });
async function addSource() {
  await action.run(() => api.post("/sources", { ...newSource }));
  Object.assign(newSource, { boardToken: "", displayName: "" });
  await sources.reload(true);
}

const sourceTone = (s: SourceDto) => (!s.lastStatus ? "neutral" : s.lastStatus === "ok" ? "ok" : "danger");
</script>

<template>
  <PageHeader title="Scheduling" subtitle="When the daily run starts and the limits that keep subscription usage small and every run bounded." />
  <ErrorBanner :message="action.error.value ?? schedules.error.value ?? settings.error.value ?? sources.error.value" @retry="schedules.reload()" />

  <section aria-labelledby="sch-h">
    <h2 id="sch-h" class="mb-3 text-[15px] font-semibold">Schedules</h2>
    <SkeletonRows v-if="!schedules.data.value" :rows="1" />
    <article v-for="s in schedules.data.value?.items ?? []" :key="s.id" class="card p-5">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 class="text-[14.5px] font-semibold">{{ s.label }}</h3>
          <p class="mt-0.5 text-[13px] text-ink-3">
            <template v-if="s.enabled && s.nextRunAt">Next run {{ dateTime(s.nextRunAt) }} Central ({{ relative(s.nextRunAt) }})</template>
            <template v-else>Paused</template>
            <span v-if="s.lastFiredFor"> · last fired {{ dateTime(s.lastFiredFor) }}</span>
          </p>
        </div>
        <button type="button" role="switch" :aria-checked="s.enabled" :aria-label="`${s.label} enabled`" class="relative h-5 w-9 shrink-0 rounded-full transition-colors" :class="s.enabled ? 'bg-ok' : 'bg-surface-3'" @click="toggleSchedule(s)"><span class="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-surface transition-transform" :class="s.enabled ? 'translate-x-4' : ''" /></button>
      </div>
      <div class="mt-4 flex flex-wrap items-end gap-4">
        <template v-if="!sDraft(s).advanced">
          <label class="block"><span class="label">Time</span><input v-model="sDraft(s).time" class="field num mt-1 block" type="time" /></label>
          <fieldset>
            <legend class="label">Days</legend>
            <div class="mt-1 flex gap-1">
              <label v-for="(d, i) in DAYS" :key="d" class="cursor-pointer">
                <input v-model="sDraft(s).days" type="checkbox" :value="i" class="peer sr-only" />
                <span class="inline-flex h-8 w-10 items-center justify-center rounded-md border border-line-strong text-[12px] text-ink-2 peer-checked:border-ink peer-checked:bg-ink peer-checked:text-bg peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--focus)]">{{ d }}</span>
              </label>
            </div>
          </fieldset>
        </template>
        <label v-else class="block"><span class="label">Cron expression</span><input v-model="sDraft(s).raw" class="field num mt-1 block w-48" /></label>
        <label class="block"><span class="label">Timezone</span>
          <select v-model="sDraft(s).timezone" class="field mt-1 block"><option v-for="z in ZONES" :key="z" :value="z">{{ z }}</option></select>
        </label>
        <button class="btn btn-primary" type="button" :disabled="action.pending.value" @click="saveSchedule(s)">Save schedule</button>
        <button class="btn btn-quiet" type="button" @click="sDraft(s).advanced = !sDraft(s).advanced">{{ sDraft(s).advanced ? "Simple editor" : "Cron expression" }}</button>
      </div>
      <p class="mt-3 text-[12px] text-ink-3">Runs are dependency-driven: each stage starts when the previous one finishes, not after a fixed delay. Changing the time never triggers a catch-up run.</p>
    </article>
  </section>

  <section class="mt-8" aria-labelledby="lim-h">
    <div class="mb-3 flex items-end justify-between gap-3">
      <div>
        <h2 id="lim-h" class="text-[15px] font-semibold">Limits</h2>
        <p class="text-[13px] text-ink-3">These bound concurrency, retries, timeouts and how much screening one run can spend.</p>
      </div>
      <button class="btn btn-primary" type="button" :disabled="!Object.keys(setDrafts).length || action.pending.value" @click="saveSettings">Save limits</button>
    </div>
    <SkeletonRows v-if="!settings.data.value" :rows="3" />
    <div v-else class="card divide-y divide-line">
      <label v-for="s in settings.data.value.items" :key="s.key" class="grid items-center gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_140px]">
        <span>
          <span class="block text-[13.5px] font-medium">{{ humanize(s.key) }}</span>
          <span class="block text-[12.5px] text-ink-3">{{ s.description }} <span class="num">({{ s.min }}–{{ s.max }})</span></span>
        </span>
        <input class="field num w-full" type="number" :min="s.min" :max="s.max" :value="setDrafts[s.key] ?? s.value" @input="setDrafts[s.key] = Number(($event.target as HTMLInputElement).value)" />
      </label>
    </div>
  </section>

  <section class="mt-8" aria-labelledby="src-h">
    <h2 id="src-h" class="text-[15px] font-semibold">Discovery sources</h2>
    <p class="mb-3 text-[13px] text-ink-3">Public job-board APIs that employers publish for exactly this purpose. No logins, no scraping of authenticated pages, no CAPTCHA handling.</p>
    <SkeletonRows v-if="!sources.data.value" :rows="4" />
    <div v-else class="card overflow-x-auto">
      <table class="table">
        <thead><tr><th>Employer</th><th>Board</th><th>Status</th><th class="text-right">Last fetch</th><th class="text-right">In scope</th><th class="hidden md:table-cell">Fetched</th><th></th></tr></thead>
        <tbody>
          <tr v-for="s in sources.data.value.items" :key="s.id" :class="s.enabled ? '' : 'opacity-60'">
            <td class="font-medium">{{ s.displayName }}</td>
            <td class="num text-[12px] text-ink-2">{{ s.adapter }}/{{ s.boardToken }}</td>
            <td><UiPill :tone="sourceTone(s)">{{ s.lastStatus ?? "never" }}</UiPill><p v-if="s.lastError" class="mt-1 max-w-[260px] truncate text-[12px] text-ink-3" :title="s.lastError">{{ s.lastError }}</p></td>
            <td class="num text-right text-ink-2">{{ s.lastPostingCount ?? "—" }}</td>
            <td class="num text-right text-ink-2">{{ s.activeJobs }}</td>
            <td class="hidden text-[12.5px] text-ink-3 md:table-cell">{{ relative(s.lastFetchedAt) }}</td>
            <td class="text-right"><button class="btn h-7 px-2 text-[12px]" type="button" @click="toggleSource(s)">{{ s.enabled ? "Disable" : "Enable" }}</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <form class="card mt-3 flex flex-wrap items-end gap-2 p-4" @submit.prevent="addSource">
      <label class="block"><span class="label">ATS</span><select v-model="newSource.adapter" class="field mt-1 block"><option value="greenhouse">Greenhouse</option><option value="lever">Lever</option><option value="ashby">Ashby</option></select></label>
      <label class="block"><span class="label">Board token</span><input v-model="newSource.boardToken" class="field num mt-1 block" placeholder="e.g. acme" required /></label>
      <label class="block flex-1"><span class="label">Employer name</span><input v-model="newSource.displayName" class="field mt-1 block w-full" placeholder="Acme" required /></label>
      <button class="btn" type="submit" :disabled="!newSource.boardToken || !newSource.displayName || action.pending.value">Add source</button>
      <p class="w-full text-[12px] text-ink-3">The token is the employer identifier in the board URL: boards.greenhouse.io/<b>acme</b>, jobs.lever.co/<b>acme</b>, jobs.ashbyhq.com/<b>acme</b>.</p>
    </form>
  </section>
</template>
