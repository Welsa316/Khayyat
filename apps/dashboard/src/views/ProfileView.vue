<script setup lang="ts">
import type { CandidateDto, CategoryDto } from "@ra/shared/api-types";
import { computed, reactive, ref } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateOnly, dateTime, humanize } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<CandidateDto>("/candidate"));
const action = useAction();
const tab = ref<"record" | "rules">("record");

const skillGroups = computed(() => {
  const map = new Map<string, { strong: string[]; platform: string[] }>();
  for (const s of data.value?.skills ?? []) {
    const g = s.group ?? "Other";
    const entry = map.get(g) ?? { strong: [], platform: [] };
    (s.supportLevel === "platform_exposure" ? entry.platform : entry.strong).push(s.name);
    map.set(g, entry);
  }
  return [...map];
});

// ---- knockout attributes
const attrDrafts = reactive<Record<string, { value: string; status: string }>>({});
function attrDraft(a: CandidateDto["attributes"][number]) {
  attrDrafts[a.key] ??= { value: a.value ?? "", status: a.status };
  return attrDrafts[a.key]!;
}
async function saveAttr(key: string) {
  const d = attrDrafts[key]!;
  await action.run(() => api.patch(`/candidate/attributes/${key}`, { value: d.value || null, status: d.status }));
  delete attrDrafts[key];
  await reload(true);
}

// ---- categories
const catDrafts = reactive<Record<string, Partial<CategoryDto>>>({});
const MONEY_FIELDS = [
  ["minHourlyRate", "Hourly floor"],
  ["minHourlyRateWithMedical", "Floor with confirmed medical"],
  ["minAnnualSalaryFullTime", "Full-time annual floor"],
  ["partTimeMinHourlyWithMedical", "Part-time hourly (needs medical)"],
  ["lightPresenceRelocationFloor", "Out-of-state light presence"],
  ["fullRelocationFloor", "Full relocation floor"],
] as const;
function catDraft(c: CategoryDto) {
  catDrafts[c.key] ??= Object.fromEntries(MONEY_FIELDS.map(([k]) => [k, c[k]]));
  return catDrafts[c.key]!;
}
async function saveCategory(c: CategoryDto) {
  const d = catDrafts[c.key]!;
  // An emptied number input yields "" at runtime; treat it as "no floor".
  const body = Object.fromEntries(MONEY_FIELDS.map(([k]) => [k, String(d[k] ?? "").trim() === "" ? null : Number(d[k])]));
  await action.run(() => api.patch(`/categories/${c.key}`, body));
  delete catDrafts[c.key];
  await reload(true);
}
async function toggleCategory(c: CategoryDto) {
  await action.run(() => api.patch(`/categories/${c.key}`, { enabled: !c.enabled }));
  await reload(true);
}

// ---- locations & exclusions
const newPlace = reactive({ kind: "primary_metro", place: "" });
const newExclusion = reactive({ pattern: "", kind: "staffing_mill", reason: "" });
async function addPlace() {
  await action.run(() => api.post("/locations", { ...newPlace }));
  newPlace.place = "";
  await reload(true);
}
async function removePlace(id: string) {
  await action.run(() => api.del(`/locations/${id}`));
  await reload(true);
}
async function addExclusion() {
  await action.run(() => api.post("/exclusions", { ...newExclusion }));
  Object.assign(newExclusion, { pattern: "", reason: "" });
  await reload(true);
}
async function removeExclusion(id: string) {
  await action.run(() => api.del(`/exclusions/${id}`));
  await reload(true);
}

const evidenceTone = (label: string) =>
  ["BUILT-NOT-DEPLOYED", "IN-DEVELOPMENT", "COLLABORATIVE", "DO-NOT-OVERSTATE"].includes(label) ? "warn" : label === "DEPLOYING" || label === "PRODUCTION / LIVE" ? "ok" : "neutral";
</script>

<template>
  <PageHeader title="Candidate" subtitle="The verified Candidate Truth File and the rules every evaluation is held to. The record is re-imported from your own source-of-truth folder and is never edited by an agent.">
    <RouterLink to="/profile/facts" class="btn">Verified facts</RouterLink>
    <div class="flex rounded-lg border border-line bg-surface p-0.5" role="tablist">
      <button type="button" role="tab" :aria-selected="tab === 'record'" class="rounded-md px-3 py-1.5 text-[13px]" :class="tab === 'record' ? 'bg-ink text-bg' : 'text-ink-2'" @click="tab = 'record'">Verified record</button>
      <button type="button" role="tab" :aria-selected="tab === 'rules'" class="rounded-md px-3 py-1.5 text-[13px]" :class="tab === 'rules' ? 'bg-ink text-bg' : 'text-ink-2'" @click="tab = 'rules'">Screening rules</button>
    </div>
  </PageHeader>
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" />

  <template v-else-if="data && tab === 'record'">
    <EmptyState v-if="!data.profile" title="No candidate record yet" body="Import it from your source-of-truth folder on the Mac: DATABASE_URL=… npm run candidate:import (see docs/OPERATIONS.md)." />
    <template v-else>
      <section class="card p-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 class="text-[20px] font-semibold tracking-[-0.02em]">{{ data.profile.fullName }}</h2>
            <p class="mt-1 text-[13.5px] text-ink-2">{{ [data.profile.city, data.profile.region].filter(Boolean).join(", ") }} · {{ data.profile.email }}</p>
            <p class="mt-1 text-[13px] text-ink-3">{{ [data.profile.portfolioUrl, data.profile.githubUrl, data.profile.linkedinUrl].filter(Boolean).join(" · ") }}</p>
          </div>
          <p class="text-[12px] text-ink-3">Record updated {{ dateTime(data.profile.updatedAt) }}</p>
        </div>
        <h3 class="label mt-5">Source documents (verbatim, versioned)</h3>
        <ul class="mt-2 grid gap-2 sm:grid-cols-2">
          <li v-for="d in data.sourceDocuments" :key="d.id" class="rounded-lg border border-line px-3 py-2 text-[12.5px]">
            <p class="font-medium text-ink">{{ d.label }}</p>
            <p class="num mt-0.5 text-ink-3">sha256 {{ d.sha256.slice(0, 12) }} · {{ (d.chars / 1000).toFixed(1) }}k chars · {{ dateOnly(d.importedAt) }}</p>
          </li>
        </ul>
      </section>

      <section class="card mt-6 p-5" aria-labelledby="attr-h">
        <h2 id="attr-h" class="text-[15px] font-semibold">Knockout facts</h2>
        <p class="mt-1 text-[13px] text-ink-3">“Unknown” is respected: the auditor lists it as missing information and never assumes it. Correct anything here and the next evaluation uses it.</p>
        <div class="mt-4 overflow-x-auto">
          <table class="table">
            <thead><tr><th>Fact</th><th>Status</th><th>Value</th><th class="hidden md:table-cell">Source</th><th></th></tr></thead>
            <tbody>
              <tr v-for="a in data.attributes" :key="a.key">
                <td class="font-medium whitespace-nowrap">{{ humanize(a.key) }}</td>
                <td>
                  <select v-model="attrDraft(a).status" class="field" :aria-label="`${a.key} status`">
                    <option value="confirmed">confirmed</option><option value="unknown">unknown</option><option value="not_applicable">n/a</option>
                  </select>
                </td>
                <td><input v-model="attrDraft(a).value" class="field w-full min-w-[160px]" :aria-label="`${a.key} value`" /></td>
                <td class="hidden max-w-[260px] text-[12px] text-ink-3 md:table-cell">{{ a.note }}</td>
                <td><button class="btn h-7 px-2 text-[12px]" type="button" :disabled="action.pending.value || (attrDraft(a).value === (a.value ?? '') && attrDraft(a).status === a.status)" @click="saveAttr(a.key)">Save</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div class="mt-6 grid gap-6 lg:grid-cols-2">
        <section class="card p-5">
          <h2 class="text-[15px] font-semibold">Education</h2>
          <ul class="mt-3 space-y-2 text-[13.5px]">
            <li v-for="e in data.education" :key="e.institution">
              <p class="font-medium">{{ e.degree }} {{ e.fieldOfStudy }}</p>
              <p class="text-ink-3">{{ e.institution }} · {{ dateOnly(e.startDate) }} – {{ dateOnly(e.endDate) }}<span v-if="e.gpa"> · GPA {{ e.gpa }}</span></p>
            </li>
          </ul>
        </section>
        <section class="card p-5">
          <h2 class="text-[15px] font-semibold">Work</h2>
          <ul class="mt-3 space-y-3 text-[13.5px]">
            <li v-for="e in data.employment" :key="e.organization + e.title">
              <p class="font-medium">{{ e.title }} <span class="font-normal text-ink-3">· {{ e.organization }}</span></p>
              <p class="text-[12.5px] text-ink-3">{{ e.periodText ?? "dates not recorded" }}</p>
              <p v-if="e.verificationNote" class="mt-0.5 text-[12.5px] text-ink-2">{{ e.verificationNote }}</p>
            </li>
          </ul>
        </section>
      </div>

      <section class="mt-6" aria-labelledby="proj-h">
        <h2 id="proj-h" class="mb-3 text-[15px] font-semibold">Projects <span class="font-normal text-ink-3">· ownership and status labels bind every claim</span></h2>
        <div class="grid gap-4 lg:grid-cols-2">
          <article v-for="p in data.projects" :key="p.slug" class="card p-5">
            <h3 class="text-[14.5px] font-semibold">{{ p.name }}</h3>
            <p class="mt-0.5 text-[12.5px] text-ink-3">{{ p.ownership ?? "ownership not stated" }}<span v-if="p.status"> · {{ p.status }}</span><span v-if="p.resumePriority"> · priority {{ p.resumePriority }}</span></p>
            <div v-if="p.evidenceLabels.length" class="mt-2 flex flex-wrap gap-1"><UiPill v-for="l in p.evidenceLabels" :key="l" :tone="evidenceTone(l)">{{ l }}</UiPill></div>
            <div v-if="p.safeClaims.length" class="mt-3">
              <p class="label">Safe to claim</p>
              <ul class="mt-1 list-disc pl-4 text-[12.5px] text-ink-2"><li v-for="c in p.safeClaims" :key="c">{{ c }}</li></ul>
            </div>
            <div v-if="p.prohibitedClaims.length" class="mt-3">
              <p class="label text-danger">Never claim</p>
              <ul class="mt-1 list-disc pl-4 text-[12.5px] text-ink-2"><li v-for="c in p.prohibitedClaims" :key="c">{{ c }}</li></ul>
            </div>
            <p v-if="p.stack.length" class="mt-3 text-[12px] leading-relaxed text-ink-3">{{ p.stack.map((s) => s.name).join(" · ") }}</p>
          </article>
        </div>
      </section>

      <section class="card mt-6 p-5" aria-labelledby="skills-h">
        <h2 id="skills-h" class="text-[15px] font-semibold">Skill inventory</h2>
        <p class="mt-1 text-[13px] text-ink-3">Solid chips are strongly supported by recent real projects. Outlined chips are platform exposure from a collaborative codebase — never presented as personal implementation.</p>
        <div class="mt-4 space-y-3">
          <div v-for="[group, s] in skillGroups" :key="group" class="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
            <p class="text-[12.5px] font-medium text-ink-2">{{ group }}</p>
            <div class="flex flex-wrap gap-1.5">
              <span v-for="n in s.strong" :key="n" class="rounded-md bg-surface-2 px-2 py-0.5 text-[12px]">{{ n }}</span>
              <span v-for="n in s.platform" :key="n" class="rounded-md px-2 py-0.5 text-[12px] text-ink-3 ring-1 ring-line-strong">{{ n }}</span>
            </div>
          </div>
        </div>
      </section>
    </template>
  </template>

  <template v-else-if="data && tab === 'rules'">
    <section aria-labelledby="cat-h">
      <h2 id="cat-h" class="mb-1 text-[15px] font-semibold">Evaluation standards and pay floors</h2>
      <p class="mb-4 text-[13px] text-ink-3">Each category is screened against its own standard. Floors are enforced twice: by the pre-screen on listed pay, and by guards on every audit verdict.</p>
      <div class="space-y-4">
        <article v-for="c in data.categories" :key="c.key" class="card p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 class="text-[14.5px] font-semibold">{{ c.label }} <span v-if="c.localOnly" class="font-normal text-ink-3">· metro only</span></h3>
              <p class="mt-0.5 text-[12.5px] text-ink-3">{{ c.description }} Master resume: {{ c.masterResumeLabel }}.</p>
            </div>
            <button type="button" role="switch" :aria-checked="c.enabled" :aria-label="`${c.label} enabled`" class="relative h-5 w-9 shrink-0 rounded-full transition-colors" :class="c.enabled ? 'bg-ok' : 'bg-surface-3'" @click="toggleCategory(c)"><span class="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-surface transition-transform" :class="c.enabled ? 'translate-x-4' : ''" /></button>
          </div>
          <div class="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <label v-for="[field, label] in MONEY_FIELDS" :key="field" class="block">
              <span class="label block min-h-[2.4em]">{{ label }}</span>
              <input v-model="catDraft(c)[field]" class="field num mt-1 w-full" type="number" min="0" step="0.5" :placeholder="'none'" />
            </label>
          </div>
          <div class="mt-3 flex justify-end"><button class="btn btn-primary" type="button" :disabled="action.pending.value" @click="saveCategory(c)">Save floors</button></div>
          <details class="mt-2 text-[12.5px]">
            <summary class="cursor-pointer text-ink-3">Evaluation standard and title rules</summary>
            <p class="mt-2 leading-relaxed whitespace-pre-line text-ink-2">{{ c.evaluationStandard }}</p>
            <p class="mt-2 text-ink-3">Included titles: {{ c.titleIncludePatterns.join(", ") }}</p>
            <p class="mt-1 text-ink-3">Excluded titles: {{ c.titleExcludePatterns.join(", ") }}</p>
          </details>
        </article>
      </div>
    </section>

    <div class="mt-8 grid gap-6 lg:grid-cols-2">
      <section class="card p-5" aria-labelledby="loc-h">
        <h2 id="loc-h" class="text-[15px] font-semibold">Locations</h2>
        <ul class="mt-3 divide-y divide-line text-[13px]">
          <li v-for="l in data.locations" :key="l.id" class="flex items-center justify-between gap-2 py-2">
            <span><UiPill>{{ humanize(l.kind) }}</UiPill> <span class="ml-1">{{ l.place }}</span></span>
            <button class="btn btn-quiet h-7 px-2 text-[12px]" type="button" @click="removePlace(l.id)">Remove</button>
          </li>
        </ul>
        <form class="mt-3 flex flex-wrap gap-2" @submit.prevent="addPlace">
          <select v-model="newPlace.kind" class="field" aria-label="Location kind"><option value="primary_metro">metro</option><option value="secondary_commute">secondary</option><option value="us_remote">remote</option></select>
          <input v-model="newPlace.place" class="field min-w-0 flex-1" placeholder="Place" aria-label="Place" required />
          <button class="btn" type="submit" :disabled="!newPlace.place">Add</button>
        </form>
      </section>
      <section class="card p-5" aria-labelledby="excl-h">
        <h2 id="excl-h" class="text-[15px] font-semibold">Skip list</h2>
        <ul class="mt-3 max-h-[340px] divide-y divide-line overflow-y-auto text-[13px]">
          <li v-for="e in data.exclusions" :key="e.id" class="flex items-center justify-between gap-2 py-2">
            <span class="min-w-0"><span class="font-medium">{{ e.pattern }}</span> <span class="text-ink-3">· {{ humanize(e.kind) }}</span></span>
            <button class="btn btn-quiet h-7 px-2 text-[12px]" type="button" @click="removeExclusion(e.id)">Remove</button>
          </li>
        </ul>
        <form class="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]" @submit.prevent="addExclusion">
          <input v-model="newExclusion.pattern" class="field" placeholder="Employer name" aria-label="Employer" required />
          <select v-model="newExclusion.kind" class="field" aria-label="Kind"><option value="staffing_mill">staffing mill</option><option value="aggregator">aggregator</option><option value="other">other</option></select>
          <input v-model="newExclusion.reason" class="field sm:col-span-2" placeholder="Why" aria-label="Reason" required />
          <button class="btn sm:col-span-2" type="submit" :disabled="!newExclusion.pattern || !newExclusion.reason">Add to skip list</button>
        </form>
      </section>
    </div>
  </template>
</template>
