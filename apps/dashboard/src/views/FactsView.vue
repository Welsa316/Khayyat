<script setup lang="ts">
import type { FactsDto } from "@ra/shared/api-types";
import { computed, reactive, ref } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import FactItem from "../components/FactItem.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { api } from "../lib/api";
import { count, dateTime, humanize } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<FactsDto>("/candidate/facts"));
const action = useAction();
const addAction = useAction();

const CATEGORIES = ["contact", "education", "employment", "client_project", "personal_project", "collaborative_project", "skill", "certification", "accomplishment", "work_authorization", "preference", "other"];
const STATUSES = ["confirmed", "inferred", "unverified"];

const filter = reactive({ category: "", status: "", q: "" });
const facts = computed(() => {
  const q = filter.q.trim().toLowerCase();
  return (data.value?.facts ?? []).filter(
    (f) =>
      (!filter.category || f.category === filter.category) &&
      (!filter.status || f.status === filter.status) &&
      (!q || f.statement.toLowerCase().includes(q) || f.key.toLowerCase().includes(q) || (f.subject ?? "").toLowerCase().includes(q)),
  );
});
const grouped = computed(() => {
  const map = new Map<string, typeof facts.value>();
  for (const f of facts.value) map.set(f.category, [...(map.get(f.category) ?? []), f]);
  return [...map];
});
const statusCounts = computed(() => Object.fromEntries(STATUSES.map((s) => [s, (data.value?.facts ?? []).filter((f) => f.status === s).length])));

const factPath = (key: string) => `/candidate/facts/${encodeURIComponent(key)}`;
async function patch(key: string, body: Record<string, unknown>) {
  const ok = await action.run(() => api.patch(factPath(key), body));
  if (ok !== undefined) await reload(true);
}
async function remove(key: string) {
  const ok = await action.run(() => api.del(factPath(key)));
  if (ok !== undefined) await reload(true);
}

const EMPTY = { category: "accomplishment", subject: "", statement: "", status: "unverified", resumeSafe: true, periodText: "" };
const form = reactive({ ...EMPTY });
const added = ref<string | null>(null);
async function add() {
  added.value = null;
  const res = await addAction.run(() =>
    api.post<{ key: string }>("/candidate/facts", {
      category: form.category,
      subject: form.subject.trim() || null,
      statement: form.statement.trim(),
      status: form.status,
      resumeSafe: form.resumeSafe,
      periodText: form.periodText.trim() || null,
    }),
  );
  if (res) {
    added.value = `Added ${res.key}.`;
    Object.assign(form, EMPTY);
    await reload(true);
  }
}

function changeSummary(c: FactsDto["changes"][number]): string {
  const before = c.before ?? {};
  const after = c.after ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  if (!c.before || !c.after) return "";
  return keys.slice(0, 3).map((k) => `${humanize(k)}: ${String(before[k] ?? "none")} to ${String(after[k] ?? "none")}`).join("; ");
}
</script>

<template>
  <RouterLink to="/profile" class="text-[13px] text-ink-3 hover:text-ink">← Candidate</RouterLink>
  <PageHeader class="mt-3" title="Verified facts" subtitle="Every resume line, cover letter sentence and form answer must cite one of these. Verify what is true, mark what is not proven, and remove what should never be said." />
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" />

  <template v-else-if="data">
    <section class="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]" aria-label="Profile version">
      <p v-if="data.profileVersion" class="text-ink-2">Profile <span class="num text-ink">v{{ data.profileVersion.version }}</span> · <span class="num">{{ count(data.profileVersion.factCount) }}</span> facts · {{ dateTime(data.profileVersion.createdAt) }}</p>
      <p v-else class="text-ink-3">No profile version yet.</p>
      <p class="text-ink-3"><span class="num text-ok">{{ statusCounts.confirmed }}</span> confirmed · <span class="num">{{ statusCounts.inferred }}</span> inferred · <span class="num text-warn">{{ statusCounts.unverified }}</span> unverified</p>
    </section>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_380px]">
      <div class="min-w-0">
        <div class="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-[180px_160px_minmax(0,1fr)]">
          <label class="block min-w-0"><span class="label">Category</span>
            <select v-model="filter.category" class="field mt-1 w-full"><option value="">All categories</option><option v-for="c in CATEGORIES" :key="c" :value="c">{{ humanize(c) }}</option></select>
          </label>
          <label class="block min-w-0"><span class="label">Status</span>
            <select v-model="filter.status" class="field mt-1 w-full"><option value="">Any status</option><option v-for="s in STATUSES" :key="s" :value="s">{{ humanize(s) }}</option></select>
          </label>
          <label class="col-span-2 block min-w-0 sm:col-span-1"><span class="label">Search</span>
            <input v-model="filter.q" class="field mt-1 w-full" type="search" placeholder="Statement, key or subject" />
          </label>
        </div>
        <EmptyState v-if="!data.facts.length" title="No facts yet" body="Import the candidate profile on the Mac. Facts are extracted from your source-of-truth documents, then verified here." />
        <EmptyState v-else-if="!facts.length" title="No facts match" body="Change the category, status or search." />
        <div v-else class="space-y-5">
          <section v-for="[category, items] in grouped" :key="category" :aria-labelledby="`fc-${category}`">
            <h2 :id="`fc-${category}`" class="mb-2 flex items-baseline gap-2"><span class="label">{{ humanize(category) }}</span><span class="num text-[12px] text-ink-3">{{ items.length }}</span></h2>
            <ul class="card divide-y divide-line">
              <FactItem v-for="f in items" :key="f.key" :fact="f" :busy="action.pending.value" @patch="patch(f.key, $event)" @remove="remove(f.key)" />
            </ul>
          </section>
        </div>
      </div>

      <aside class="min-w-0 space-y-6">
        <form class="card space-y-3 p-5" aria-labelledby="addfact-h" @submit.prevent="add">
          <h2 id="addfact-h" class="text-[15px] font-semibold">Add a fact</h2>
          <div class="grid grid-cols-2 gap-3">
            <label class="block min-w-0"><span class="label">Category</span>
              <select v-model="form.category" class="field mt-1 w-full"><option v-for="c in CATEGORIES" :key="c" :value="c">{{ humanize(c) }}</option></select>
            </label>
            <label class="block min-w-0"><span class="label">Status</span>
              <select v-model="form.status" class="field mt-1 w-full"><option v-for="s in STATUSES" :key="s" :value="s">{{ humanize(s) }}</option></select>
            </label>
          </div>
          <label class="block"><span class="label">Subject</span><input v-model="form.subject" class="field mt-1 w-full" type="text" maxlength="200" placeholder="Employer, project or skill" /></label>
          <label class="block"><span class="label">Statement</span><textarea v-model="form.statement" class="field mt-1 w-full" rows="3" maxlength="2000" required /></label>
          <label class="block"><span class="label">Period</span><input v-model="form.periodText" class="field mt-1 w-full" type="text" maxlength="120" placeholder="For example: 2022 to 2024" /></label>
          <label class="flex items-start gap-2 text-[13px] text-ink-2">
            <input v-model="form.resumeSafe" type="checkbox" class="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
            <span>Documents may cite this</span>
          </label>
          <ErrorBanner :message="addAction.error.value" />
          <p v-if="added" class="text-[12.5px] text-ok" role="status">{{ added }}</p>
          <button class="btn btn-primary w-full justify-center" type="submit" :disabled="!form.statement.trim() || addAction.pending.value">Add fact</button>
        </form>

        <section class="card p-5" aria-labelledby="changes-h">
          <h2 id="changes-h" class="text-[15px] font-semibold">Changes</h2>
          <p class="mt-0.5 text-[12px] text-ink-3">Latest 100</p>
          <p v-if="!data.changes.length" class="mt-2 text-[13px] text-ink-3">No changes recorded.</p>
          <ol v-else class="mt-3 max-h-[640px] divide-y divide-line overflow-y-auto text-[12.5px]">
            <li v-for="c in data.changes" :key="c.id" class="py-2">
              <p><span class="font-medium text-ink">{{ humanize(c.changeType) }}</span> <span class="num text-ink-2 break-all">{{ c.factKey }}</span></p>
              <p v-if="changeSummary(c)" class="mt-0.5 line-clamp-3 break-words text-ink-3">{{ changeSummary(c) }}</p>
              <p class="mt-0.5 text-[11.5px] text-ink-3">{{ humanize(c.actor) }} · {{ dateTime(c.createdAt) }}</p>
            </li>
          </ol>
        </section>
      </aside>
    </div>
  </template>
</template>
