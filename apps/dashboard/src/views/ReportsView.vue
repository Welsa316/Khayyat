<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import MarkdownView from "../components/MarkdownView.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import type { FollowUpRow, NotificationRow, WeeklyReportRow } from "../lib/autonomy";
import { count, dateOnly, dateTime, humanize } from "../lib/format";
import type { Tone } from "../lib/pipeline";
import { useAsync } from "../lib/use-async";

const route = useRoute();
const router = useRouter();
const TABS = [
  { value: "weekly", label: "Weekly reviews" },
  { value: "notifications", label: "Notifications" },
  { value: "follow-ups", label: "Follow-ups" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const tab = computed<Tab>(() => (TABS.some((t) => t.value === route.query.tab) ? (route.query.tab as Tab) : "weekly"));
const setTab = (t: Tab) => router.replace({ query: { ...route.query, tab: t } });

const weekly = useAsync(() => api.get<{ items: WeeklyReportRow[] }>("/weekly-reports"));
const notifications = useAsync(() => api.get<{ items: NotificationRow[] }>("/notifications"), { refreshMs: 60_000 });
const followUps = useAsync(() => api.get<{ items: FollowUpRow[] }>("/follow-ups"), { refreshMs: 60_000 });

// ---- Weekly reviews: pick a week, read it in full.
const selectedId = ref<string | null>(null);
watch(() => weekly.data.value, (d) => {
  if (d && !d.items.some((w) => w.id === selectedId.value)) selectedId.value = d.items[0]?.id ?? null;
});
const selected = computed(() => weekly.data.value?.items.find((w) => w.id === selectedId.value) ?? null);
const metricLabel = (key: string) => humanize(key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase());
const weekLabel = (d: string) => `Week of ${dateOnly(`${d}T12:00:00Z`)}`;

// ---- Notifications
const PRIORITY_TONE: Record<string, Tone> = { urgent: "danger", high: "warn", normal: "neutral" };
const isInternal = (link: string | null): link is string => Boolean(link && link.startsWith("/") && !link.startsWith("//"));

// ---- Follow-ups
const FOLLOW_UP_TONE: Record<string, Tone> = { planned: "neutral", drafted: "accent", approved: "ok", sent: "ok", skipped: "neutral", cancelled: "neutral" };
const FOLLOW_UP_STATUS: Record<string, string> = {
  planned: "Planned",
  drafted: "Draft ready for you",
  approved: "Approved, not sent",
  sent: "Sent",
  skipped: "Skipped",
  cancelled: "Cancelled",
};
const sortedFollowUps = computed(() => [...(followUps.data.value?.items ?? [])].sort((a, b) => a.dueOn.localeCompare(b.dueOn)));
</script>

<template>
  <PageHeader title="Reports" subtitle="The weekly strategy review, what the agency has told you, and the follow-ups it is planning. Recommendations are advice only: nothing here changes a setting." />
  <div class="mb-5 flex w-full rounded-lg border border-line bg-surface p-0.5 sm:inline-flex sm:w-auto" role="tablist" aria-label="Report">
    <button
      v-for="t in TABS"
      :key="t.value"
      type="button"
      role="tab"
      :aria-selected="tab === t.value"
      class="flex-1 rounded-md px-3 py-1.5 text-[13px] sm:flex-none"
      :class="tab === t.value ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'"
      @click="setTab(t.value)"
    >{{ t.label }}</button>
  </div>

  <!-- Weekly reviews -->
  <template v-if="tab === 'weekly'">
    <ErrorBanner :message="weekly.error.value" @retry="weekly.reload()" />
    <SkeletonRows v-if="weekly.loading.value && !weekly.data.value" :rows="4" />
    <EmptyState v-else-if="!weekly.data.value?.items.length" title="No weekly review yet" body="The performance analyst writes one every Sunday evening from the week's numbers." />
    <div v-else class="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Weeks" class="min-w-0">
        <label class="block lg:hidden"><span class="label">Week</span>
          <select v-model="selectedId" class="field mt-1 w-full">
            <option v-for="w in weekly.data.value.items" :key="w.id" :value="w.id">{{ weekLabel(w.weekStart) }}</option>
          </select>
        </label>
        <ul class="hidden space-y-1 lg:block">
          <li v-for="w in weekly.data.value.items" :key="w.id">
            <button
              type="button"
              class="w-full rounded-md px-3 py-2 text-left text-[13px] transition-colors"
              :class="w.id === selectedId ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'"
              :aria-current="w.id === selectedId ? 'true' : undefined"
              @click="selectedId = w.id"
            >{{ weekLabel(w.weekStart) }}</button>
          </li>
        </ul>
      </nav>

      <article v-if="selected" class="min-w-0 space-y-6">
        <header class="card p-5">
          <p class="label">{{ weekLabel(selected.weekStart) }}</p>
          <h2 class="mt-1.5 text-[18px] leading-snug font-semibold tracking-[-0.01em]">{{ selected.headline }}</h2>
          <p class="mt-1 text-[12px] text-ink-3">{{ selected.modelUsed ?? "model not recorded" }} · {{ dateTime(selected.createdAt) }}</p>
          <dl v-if="Object.keys(selected.metrics ?? {}).length" class="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 sm:grid-cols-3 xl:grid-cols-4">
            <div v-for="(v, k) in selected.metrics" :key="k" class="min-w-0">
              <dt class="truncate text-[12px] text-ink-3">{{ metricLabel(String(k)) }}</dt>
              <dd class="num mt-0.5 text-[18px] font-light tracking-[-0.02em]">{{ count(v) }}</dd>
            </div>
          </dl>
        </header>

        <div class="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
          <section class="card min-w-0 p-5" aria-labelledby="summary-h">
            <h3 id="summary-h" class="text-[15px] font-semibold">Review</h3>
            <MarkdownView class="mt-3" :source="selected.contentMd" />
          </section>
          <section class="card min-w-0 p-5" aria-labelledby="rec-h">
            <h3 id="rec-h" class="text-[15px] font-semibold">Recommendations</h3>
            <p class="mt-0.5 text-[12.5px] text-ink-3">Nothing is applied automatically. Change a setting yourself if you agree.</p>
            <p v-if="!selected.recommendations.length" class="mt-3 text-[13px] text-ink-3">None this week.</p>
            <ul v-else class="mt-3 space-y-3">
              <li v-for="(r, i) in selected.recommendations" :key="i" class="rounded-lg border border-line p-3">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="label">{{ r.area }}</span>
                  <UiPill v-if="r.requiresApproval" tone="warn">needs your approval</UiPill>
                </div>
                <p class="mt-1.5 text-[13.5px] leading-relaxed text-ink">{{ r.recommendation }}</p>
                <p class="mt-1 text-[12.5px] leading-relaxed text-ink-3">Evidence: {{ r.evidence }}</p>
              </li>
            </ul>
          </section>
        </div>
      </article>
    </div>
  </template>

  <!-- Notifications -->
  <template v-else-if="tab === 'notifications'">
    <ErrorBanner :message="notifications.error.value" @retry="notifications.reload()" />
    <SkeletonRows v-if="notifications.loading.value && !notifications.data.value" :rows="4" />
    <EmptyState v-else-if="!notifications.data.value?.items.length" title="No notifications" body="Submissions, unconfirmed submissions, interview requests and system problems are announced here and on the Mac." />
    <ul v-else class="card divide-y divide-line">
      <li v-for="n in notifications.data.value.items" :key="n.id" class="px-4 py-3.5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-6 sm:px-5">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <UiPill :tone="PRIORITY_TONE[n.priority] ?? 'neutral'">{{ n.priority }}</UiPill>
            <UiPill>{{ humanize(n.kind) }}</UiPill>
          </div>
          <p class="mt-1.5 text-[14px] font-medium break-words">{{ n.title }}</p>
          <p class="mt-0.5 text-[13px] leading-relaxed break-words text-ink-2">{{ n.body }}</p>
          <RouterLink v-if="isInternal(n.link)" :to="n.link" class="mt-1 inline-block text-[13px] text-accent hover:underline">Open</RouterLink>
        </div>
        <div class="mt-2 text-[12px] text-ink-3 sm:mt-0 sm:text-right">
          <p>{{ dateTime(n.createdAt) }}</p>
          <p>{{ n.deliveredAt ? `Shown on the Mac ${dateTime(n.deliveredAt)}` : "Not yet shown on the Mac" }}</p>
        </div>
      </li>
    </ul>
  </template>

  <!-- Follow-ups -->
  <template v-else>
    <ErrorBanner :message="followUps.error.value" @retry="followUps.reload()" />
    <SkeletonRows v-if="followUps.loading.value && !followUps.data.value" :rows="4" />
    <EmptyState v-else-if="!sortedFollowUps.length" title="No follow-ups planned" body="After a verified submission with no reply, the agency plans a status inquiry and drafts it for you. Drafts are never sent without you." />
    <template v-else>
      <div class="card hidden overflow-hidden md:block"><table class="table">
        <thead><tr><th>Due</th><th>Application</th><th>Kind</th><th>Status</th><th>Reason</th><th><span class="sr-only">Draft</span></th></tr></thead>
        <tbody>
          <tr v-for="f in sortedFollowUps" :key="f.id">
            <td class="num whitespace-nowrap">{{ dateOnly(`${f.dueOn}T12:00:00Z`) }}</td>
            <td><RouterLink :to="`/applications/${f.applicationId}`" class="hover:text-accent hover:underline">{{ f.jobTitle }}</RouterLink><span class="block text-[12px] text-ink-3">{{ f.employer }}</span></td>
            <td class="text-ink-2">{{ humanize(f.category) }}</td>
            <td><UiPill :tone="FOLLOW_UP_TONE[f.status] ?? 'neutral'">{{ FOLLOW_UP_STATUS[f.status] ?? humanize(f.status) }}</UiPill></td>
            <td class="text-[12.5px] text-ink-2">{{ f.reason }}</td>
            <td class="whitespace-nowrap"><RouterLink v-if="f.communicationId" :to="{ path: '/communications', query: { view: 'drafts' } }" class="text-[13px] text-accent hover:underline">Open draft</RouterLink></td>
          </tr>
        </tbody>
      </table></div>
      <ul class="space-y-3 md:hidden">
        <li v-for="f in sortedFollowUps" :key="f.id" class="card p-4">
          <div class="flex flex-wrap items-center gap-2">
            <UiPill :tone="FOLLOW_UP_TONE[f.status] ?? 'neutral'">{{ FOLLOW_UP_STATUS[f.status] ?? humanize(f.status) }}</UiPill>
            <span class="text-[12px] text-ink-3">due <span class="num">{{ dateOnly(`${f.dueOn}T12:00:00Z`) }}</span></span>
          </div>
          <RouterLink :to="`/applications/${f.applicationId}`" class="mt-1.5 block text-[14px] font-medium hover:text-accent">{{ f.jobTitle }}</RouterLink>
          <p class="text-[12.5px] text-ink-3">{{ f.employer }} · {{ humanize(f.category) }}</p>
          <p class="mt-1 text-[13px] leading-relaxed text-ink-2">{{ f.reason }}</p>
          <RouterLink v-if="f.communicationId" :to="{ path: '/communications', query: { view: 'drafts' } }" class="mt-1.5 inline-block text-[13px] text-accent hover:underline">Open draft</RouterLink>
        </li>
      </ul>
    </template>
  </template>
</template>
