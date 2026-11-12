<script setup lang="ts">
import type { HumanActionDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ReconcileSubmission from "../components/autonomy/ReconcileSubmission.vue";
import SubmissionDecision from "../components/autonomy/SubmissionDecision.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { ACTION_GROUP_ORDER, hoursUntil } from "../lib/autonomy";
import { dateTime, humanize, relative } from "../lib/format";
import { docLabel, documentPdf, hostOf, isSafeExternalUrl, PRIORITY_RANK, statusLabel } from "../lib/pipeline";
import { useAction } from "../lib/use-async";

const status = ref<"open" | "resolved" | "dismissed">("open");
const items = ref<HumanActionDto[] | null>(null);
const error = ref<string | null>(null);
const notes = ref<Record<string, string>>({});
const action = useAction();
const resumed = ref<string | null>(null);
const includeDeferred = ref(false);

async function load() {
  try {
    const deferred = status.value === "open" && includeDeferred.value ? "&includeDeferred=true" : "";
    items.value = (await api.get<{ items: HumanActionDto[] }>(`/human-actions?status=${status.value}${deferred}`)).items;
    error.value = null;
  } catch (err) {
    error.value = (err as Error).message;
  }
}
watch([status, includeDeferred], () => {
  items.value = null;
  resumed.value = null;
  void load();
}, { immediate: true });

const sorted = computed(() =>
  [...(items.value ?? [])].sort(
    (a, b) =>
      (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3) ||
      (a.deadlineAt ?? "9999").localeCompare(b.deadlineAt ?? "9999") ||
      b.createdAt.localeCompare(a.createdAt),
  ),
);

// The API assigns each action its group; this only orders them.
const GROUP_ORDER: readonly string[] = ACTION_GROUP_ORDER;
const groups = computed(() => {
  const by = new Map<string, HumanActionDto[]>();
  for (const item of sorted.value) by.set(item.group, [...(by.get(item.group) ?? []), item]);
  return [...by.entries()]
    .sort(([a], [b]) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99))
    .map(([group, list]) => ({ group, list }));
});

const isDeferred = (item: HumanActionDto) => (hoursUntil(item.deferredUntil) ?? 0) > 0;
const deadlineHours = (item: HumanActionDto) => hoursUntil(item.deadlineAt);
const APPROVAL_KINDS = ["final_submission_approval", "submission_approval"];

const DEFER = [
  { hours: 4, label: "4 hours" },
  { hours: 24, label: "1 day" },
  { hours: 72, label: "3 days" },
] as const;

async function defer(item: HumanActionDto, hours: number, label: string) {
  resumed.value = null;
  const ok = await action.run(() => api.post(`/human-actions/${item.id}/defer`, { hours }));
  if (ok !== undefined) resumed.value = `Deferred for ${label}: ${item.title}. It returns to this list after that.`;
  await load();
}

async function decided(message: string) {
  resumed.value = message;
  await load();
}

async function close(item: HumanActionDto, verb: "resolve" | "dismiss") {
  resumed.value = null;
  const res = await action.run(() => api.post<{ resumedApplicationId?: string | null; resumedTo?: string | null }>(`/human-actions/${item.id}/${verb}`, { note: notes.value[item.id]?.trim() || undefined }));
  if (res?.resumedApplicationId) resumed.value = `${item.jobTitle ?? "The application"} resumed at ${statusLabel(res.resumedTo ?? "its next step").toLowerCase()}.`;
  await load();
}

const KIND_HELP: Record<string, string> = {
  auth_required: "Agent work is paused until this is fixed.",
  usage_limit: "Clears itself when the limit resets.",
  verify_information: "Check these before you spend time applying.",
  task_failed: "The system gave up after its retries.",
  source_failing: "A job board stopped responding.",
  final_submission_approval: "Everything is prepared. Approve to let the agency submit it, or submit it yourself and record the confirmation.",
  submission_verification: "Submit was clicked but no confirmation was captured. The agency does not retry on its own.",
  interview_scheduling: "An employer asked for interview times.",
  document_qa_failed: "The documents did not pass review within the revision limit.",
  sensitive_answer: "The form asks something only you should answer.",
  unknown_question: "The form asks something your verified facts do not settle.",
};
</script>

<template>
  <PageHeader title="Needs you" subtitle="The few things only you can do, grouped by kind. Each item was opened by the system for a concrete reason. Done resumes the application where it stopped; your note goes into the audit log." />
  <div class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
    <div class="flex w-full rounded-lg border border-line bg-surface p-0.5 sm:inline-flex sm:w-auto" role="tablist" aria-label="Status">
      <button v-for="s in (['open', 'resolved', 'dismissed'] as const)" :key="s" type="button" role="tab" :aria-selected="status === s" class="flex-1 rounded-md px-3 py-1.5 text-[13px] capitalize sm:flex-none" :class="status === s ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'" @click="status = s">{{ s }}</button>
    </div>
    <label v-if="status === 'open'" class="flex items-center gap-2 text-[13px] text-ink-2">
      <input v-model="includeDeferred" type="checkbox" class="h-4 w-4 accent-[var(--accent)]" />
      Show deferred items
    </label>
  </div>
  <ErrorBanner :message="error ?? action.error.value" @retry="load" />
  <p v-if="resumed" class="mb-4 rounded-[10px] bg-ok-soft px-4 py-3 text-[13px] text-ok" role="status">{{ resumed }}</p>
  <SkeletonRows v-if="!items" :rows="3" />
  <EmptyState v-else-if="!sorted.length" :title="status === 'open' ? 'Nothing needs you right now' : `No ${status} items`" :body="status === 'open' ? 'When an application needs an answer or your approval, a run fails, or Claude needs signing in, it appears here. Deferred items stay hidden until their time comes.' : undefined" />
  <div v-else class="space-y-8">
    <section v-for="g in groups" :key="g.group" :aria-label="g.group">
      <h2 class="label mb-3 flex items-center gap-2">{{ g.group }} <span class="num rounded bg-surface-2 px-1.5 text-ink-2">{{ g.list.length }}</span></h2>
      <ul class="space-y-3">
        <li v-for="item in g.list" :key="item.id" class="card p-4 sm:p-5" :class="isDeferred(item) ? 'opacity-75' : ''">
          <div class="flex flex-wrap items-center gap-2">
            <UiPill :tone="item.priority === 'high' ? 'danger' : item.priority === 'normal' ? 'warn' : 'neutral'">{{ item.priority }}</UiPill>
            <UiPill>{{ humanize(item.kind) }}</UiPill>
            <UiPill v-if="item.deadlineAt && item.status === 'open'" :tone="(deadlineHours(item) ?? 99) < 24 ? 'danger' : 'neutral'">
              {{ (deadlineHours(item) ?? 0) < 0 ? `overdue, was due ${relative(item.deadlineAt)}` : `due ${relative(item.deadlineAt)}` }}
            </UiPill>
            <UiPill v-if="isDeferred(item)" tone="accent">deferred until {{ dateTime(item.deferredUntil) }}</UiPill>
            <span class="text-[12px] text-ink-3">{{ dateTime(item.createdAt) }}</span>
          </div>
          <h3 class="mt-2 text-[15px] font-semibold">{{ item.title }}</h3>
          <p v-if="item.jobTitle || item.employer" class="text-[13px] text-ink-2">{{ item.jobTitle }}<span v-if="item.jobTitle && item.employer"> at </span>{{ item.employer }}</p>
          <p v-if="KIND_HELP[item.kind]" class="text-[12.5px] text-ink-3">{{ KIND_HELP[item.kind] }}</p>

          <div class="mt-3 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-6">
            <div class="min-w-0">
              <div v-if="item.requiredAction" class="rounded-lg bg-surface-2 px-3 py-2">
                <p class="label">What to do</p>
                <p class="mt-1 text-[13.5px] leading-relaxed text-ink">{{ item.requiredAction }}</p>
              </div>
              <p class="mt-2 text-[13px] leading-relaxed whitespace-pre-line text-ink-2">{{ item.detail }}</p>
              <p v-if="item.resumeInstructions" class="mt-2 text-[12.5px] leading-relaxed text-ink-2"><span class="font-medium text-ink">After you act:</span> {{ item.resumeInstructions }}</p>
            </div>
            <dl class="mt-3 space-y-2 text-[12.5px] lg:mt-0">
              <div v-if="item.deadlineAt"><dt class="label">Deadline</dt><dd class="mt-0.5 text-ink-2">{{ dateTime(item.deadlineAt) }}</dd></div>
              <div v-if="item.lastCompletedStep"><dt class="label">Last completed step</dt><dd class="mt-0.5 text-ink-2">{{ item.lastCompletedStep }}</dd></div>
              <div v-if="item.resumeToStatus"><dt class="label">Resumes at</dt><dd class="mt-0.5 text-ink-2">{{ statusLabel(item.resumeToStatus) }}</dd></div>
              <div v-if="item.documents.length">
                <dt class="label">Documents</dt>
                <dd class="mt-1 flex flex-wrap gap-1.5">
                  <a v-for="d in item.documents" :key="d.id" :href="documentPdf(d.id)" target="_blank" rel="noopener" class="btn h-7 px-2 text-[12px]">{{ docLabel(d.kind) }} v<span class="num">{{ d.version }}</span> PDF</a>
                </dd>
              </div>
              <div class="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[13px]">
                <RouterLink v-if="item.applicationId" :to="`/applications/${item.applicationId}`" class="text-accent hover:underline">Open the application</RouterLink>
                <RouterLink v-else-if="item.jobId" :to="`/jobs/${item.jobId}`" class="text-accent hover:underline">Open the role</RouterLink>
                <a v-if="isSafeExternalUrl(item.applicationUrl)" :href="item.applicationUrl" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">Employer form on {{ hostOf(item.applicationUrl) }} ↗</a>
              </div>
            </dl>
          </div>

          <template v-if="item.status === 'open'">
            <div v-if="item.applicationId && (APPROVAL_KINDS.includes(item.kind) || item.kind === 'submission_verification')" class="mt-4 border-t border-line pt-4">
              <SubmissionDecision v-if="APPROVAL_KINDS.includes(item.kind)" :application-id="item.applicationId" :employer="item.employer" :job-title="item.jobTitle" @changed="decided" />
              <ReconcileSubmission v-else :application-id="item.applicationId" :action-id="item.id" :employer="item.employer" :job-title="item.jobTitle" @changed="decided" />
            </div>
            <div class="mt-4 flex flex-col gap-2 border-t border-line pt-4 xl:flex-row xl:items-center">
              <input v-model="notes[item.id]" class="field flex-1" type="text" maxlength="1000" placeholder="Note (optional)" :aria-label="`Note for ${item.title}`" />
              <div class="flex flex-wrap items-center gap-2">
                <button v-if="item.kind !== 'submission_verification'" class="btn btn-primary" type="button" :disabled="action.pending.value" @click="close(item, 'resolve')">Done</button>
                <button class="btn" type="button" :disabled="action.pending.value" @click="close(item, 'dismiss')">Dismiss</button>
                <div class="flex items-center gap-1" role="group" :aria-label="`Defer ${item.title}`">
                  <span class="px-1 text-[12.5px] text-ink-3">Defer</span>
                  <button v-for="d in DEFER" :key="d.hours" class="btn btn-quiet h-8 px-2 text-[12.5px]" type="button" :disabled="action.pending.value" :aria-label="`Defer for ${d.label}`" @click="defer(item, d.hours, d.label)">{{ d.label }}</button>
                </div>
              </div>
            </div>
          </template>
          <p v-else class="mt-3 text-[12.5px] text-ink-3">{{ humanize(item.status) }} {{ dateTime(item.resolvedAt) }}<span v-if="item.resolutionNote">: {{ item.resolutionNote }}</span></p>
        </li>
      </ul>
    </section>
  </div>
</template>
