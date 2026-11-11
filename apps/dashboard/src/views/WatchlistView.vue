<script setup lang="ts">
import type { WatchlistItemDto } from "@ra/shared/api-types";
import { computed, reactive } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateOnly, humanize, relative } from "../lib/format";
import { hostOf, isSafeExternalUrl, type Tone } from "../lib/pipeline";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<{ items: WatchlistItemDto[] }>("/watchlist"));
const action = useAction();
const addAction = useAction();

const STATUS_ORDER = ["proposed", "active", "paused", "unsupported", "rejected"];
const STATUS_TITLE: Record<string, string> = {
  proposed: "Proposed",
  active: "Watching",
  paused: "Paused",
  unsupported: "Unsupported",
  rejected: "Rejected",
};
const STATUS_HELP: Record<string, string> = {
  proposed: "Suggested by a recruiter agent or added without a careers page. Activate to start checking it.",
  unsupported: "The careers page could not be read as a job board or structured listings.",
};
const STATUS_TONE: Record<string, Tone> = { proposed: "accent", active: "ok", paused: "neutral", unsupported: "warn", rejected: "neutral" };
const SECTORS = ["healthcare", "university", "msp", "software", "engineering", "logistics", "government_contractor", "government", "regional_employer", "remote_friendly", "other"];
const SECTOR_LABEL: Record<string, string> = { msp: "Managed services", government_contractor: "Government contractor", regional_employer: "Regional employer", remote_friendly: "Remote friendly" };
const sectorLabel = (s: string) => SECTOR_LABEL[s] ?? humanize(s);
const ADAPTER_LABEL: Record<string, string> = { jsonld: "careers page markup" };

const groups = computed(() => {
  const items = data.value?.items ?? [];
  const order = [...STATUS_ORDER, ...new Set(items.map((i) => i.status).filter((s) => !STATUS_ORDER.includes(s)))];
  return order.map((status) => ({ status, items: items.filter((i) => i.status === status) })).filter((g) => g.items.length);
});

// A careers URL typed inline when activating an entry that has none.
const urlDrafts = reactive<Record<string, string>>({});
async function setStatus(item: WatchlistItemDto, status: "active" | "paused" | "rejected") {
  const body: Record<string, unknown> = { status };
  const typed = urlDrafts[item.id]?.trim();
  if (status === "active" && !item.careersUrl) {
    if (!typed) {
      action.error.value = `Add a careers URL for ${item.employerName} before activating it.`;
      return;
    }
    body.careersUrl = typed;
  }
  const ok = await action.run(() => api.patch(`/watchlist/${item.id}`, body));
  if (ok !== undefined) {
    delete urlDrafts[item.id];
    await reload(true);
  }
}

const EMPTY = { employerName: "", careersUrl: "", website: "", sector: "other", region: "", reason: "" };
const form = reactive({ ...EMPTY });
const careersError = computed(() => (form.careersUrl.trim() && !form.careersUrl.trim().startsWith("https://") ? "Use the https careers page URL." : null));
async function add() {
  const ok = await addAction.run(() =>
    api.post("/watchlist", {
      employerName: form.employerName.trim(),
      careersUrl: form.careersUrl.trim() || null,
      website: form.website.trim() || null,
      sector: form.sector,
      region: form.region.trim() || null,
      reason: form.reason.trim() || null,
    }),
  );
  if (ok !== undefined) {
    Object.assign(form, EMPTY);
    await reload(true);
  }
}
</script>

<template>
  <PageHeader title="Watchlist" subtitle="Employers checked on every discovery run, beyond the public job boards. Recruiter agents propose employers; nothing is watched until you activate it." />
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />

  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
    <div class="min-w-0">
      <SkeletonRows v-if="loading && !data" :rows="5" />
      <EmptyState v-else-if="data && !data.items.length" title="No employers on the watchlist" body="Add one with its careers page, or run employer scouting and review the recruiters' proposals here." />
      <div v-else class="space-y-6">
        <section v-for="g in groups" :key="g.status" :aria-labelledby="`wl-${g.status}`">
          <h2 :id="`wl-${g.status}`" class="mb-1 flex items-baseline gap-2">
            <span class="label">{{ STATUS_TITLE[g.status] ?? humanize(g.status) }}</span>
            <span class="num text-[12px] text-ink-3">{{ g.items.length }}</span>
          </h2>
          <p v-if="STATUS_HELP[g.status]" class="mb-2 text-[12.5px] text-ink-3">{{ STATUS_HELP[g.status] }}</p>
          <ul class="card divide-y divide-line">
            <li v-for="item in g.items" :key="item.id" class="p-4">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <p class="text-[14px] font-semibold break-words">{{ item.employerName }}</p>
                  <div class="mt-1 flex flex-wrap items-center gap-1.5">
                    <UiPill :tone="STATUS_TONE[item.status] ?? 'neutral'">{{ STATUS_TITLE[item.status] ?? humanize(item.status) }}</UiPill>
                    <UiPill>{{ sectorLabel(item.sector) }}</UiPill>
                    <UiPill :tone="item.origin === 'recruiter_suggested' ? 'accent' : 'neutral'">
                      {{ item.origin === "recruiter_suggested" ? `Suggested${item.suggestedByAgent ? ` by ${humanize(item.suggestedByAgent)}` : ""}` : item.origin === "seed" ? "Seeded" : "Added by you" }}
                    </UiPill>
                    <span v-if="item.region" class="text-[12px] text-ink-3">{{ item.region }}</span>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <button v-if="item.status !== 'active'" class="btn h-7 px-2 text-[12px]" type="button" :disabled="action.pending.value" @click="setStatus(item, 'active')">Activate</button>
                  <button v-if="item.status === 'active'" class="btn h-7 px-2 text-[12px]" type="button" :disabled="action.pending.value" @click="setStatus(item, 'paused')">Pause</button>
                  <button v-if="item.status !== 'rejected'" class="btn btn-quiet h-7 px-2 text-[12px]" type="button" :disabled="action.pending.value" @click="setStatus(item, 'rejected')">Reject</button>
                </div>
              </div>
              <p v-if="item.reason" class="mt-2 text-[13px] leading-relaxed text-ink-2">{{ item.reason }}</p>
              <dl class="mt-2 grid gap-x-4 gap-y-1.5 text-[12.5px] sm:grid-cols-2">
                <div class="min-w-0">
                  <dt class="label">Careers page</dt>
                  <dd class="mt-0.5 truncate">
                    <a v-if="isSafeExternalUrl(item.careersUrl)" :href="item.careersUrl" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">{{ hostOf(item.careersUrl) }}</a>
                    <span v-else-if="item.careersUrl" class="text-ink-2">{{ item.careersUrl }}</span>
                    <span v-else class="text-ink-3">None yet</span>
                  </dd>
                </div>
                <div class="min-w-0">
                  <dt class="label">Detected source</dt>
                  <dd class="mt-0.5 truncate text-ink-2">
                    <template v-if="item.detectedAdapter"><span>{{ ADAPTER_LABEL[item.detectedAdapter] ?? item.detectedAdapter }}</span><span v-if="item.detectedBoardToken && item.detectedAdapter !== 'jsonld'" class="num"> / {{ item.detectedBoardToken }}</span></template>
                    <span v-else class="text-ink-3">Not detected</span>
                  </dd>
                </div>
              </dl>
              <p v-if="item.checkNote" class="mt-2 text-[12.5px] leading-relaxed text-ink-3">{{ item.checkNote }}<span v-if="item.lastCheckedAt"> Checked {{ relative(item.lastCheckedAt) }}.</span></p>
              <p v-else class="mt-2 text-[12px] text-ink-3">Added {{ dateOnly(item.createdAt) }}<span v-if="item.lastCheckedAt"> · checked {{ relative(item.lastCheckedAt) }}</span></p>
              <label v-if="!item.careersUrl && item.status !== 'active' && item.status !== 'rejected'" class="mt-3 block">
                <span class="label">Careers URL to activate</span>
                <input v-model="urlDrafts[item.id]" class="field mt-1 w-full" type="url" placeholder="https://" />
              </label>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <aside class="min-w-0">
      <form class="card space-y-3 p-5 lg:sticky lg:top-6" aria-labelledby="add-h" @submit.prevent="add">
        <h2 id="add-h" class="text-[15px] font-semibold">Add an employer</h2>
        <p class="text-[12.5px] leading-relaxed text-ink-3">With a careers URL it is watched from the next run, through its public job board or the page's structured listings.</p>
        <label class="block"><span class="label">Employer name</span><input v-model="form.employerName" class="field mt-1 w-full" type="text" required minlength="2" maxlength="200" /></label>
        <label class="block"><span class="label">Careers page URL</span><input v-model="form.careersUrl" class="field mt-1 w-full" type="url" maxlength="500" placeholder="https://" :aria-invalid="!!careersError" aria-describedby="careers-err" /></label>
        <p v-if="careersError" id="careers-err" class="text-[12px] text-danger">{{ careersError }}</p>
        <label class="block"><span class="label">Website</span><input v-model="form.website" class="field mt-1 w-full" type="url" maxlength="500" placeholder="https://" /></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block min-w-0"><span class="label">Sector</span>
            <select v-model="form.sector" class="field mt-1 w-full"><option v-for="s in SECTORS" :key="s" :value="s">{{ sectorLabel(s) }}</option></select>
          </label>
          <label class="block min-w-0"><span class="label">Region</span><input v-model="form.region" class="field mt-1 w-full" type="text" maxlength="100" /></label>
        </div>
        <label class="block"><span class="label">Why watch them</span><textarea v-model="form.reason" class="field mt-1 w-full" rows="2" maxlength="1000" /></label>
        <ErrorBanner :message="addAction.error.value" />
        <button class="btn btn-primary w-full justify-center" type="submit" :disabled="form.employerName.trim().length < 2 || !!careersError || addAction.pending.value">Add to watchlist</button>
      </form>
    </aside>
  </div>
</template>
