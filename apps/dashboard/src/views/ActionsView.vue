<script setup lang="ts">
import type { HumanActionDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, humanize } from "../lib/format";
import { docLabel, documentPdf, hostOf, isSafeExternalUrl, PRIORITY_RANK, statusLabel } from "../lib/pipeline";
import { useAction } from "../lib/use-async";

const status = ref<"open" | "resolved" | "dismissed">("open");
const items = ref<HumanActionDto[] | null>(null);
const error = ref<string | null>(null);
const notes = ref<Record<string, string>>({});
const action = useAction();
const resumed = ref<string | null>(null);

async function load() {
  try {
    items.value = (await api.get<{ items: HumanActionDto[] }>(`/human-actions?status=${status.value}`)).items;
    error.value = null;
  } catch (err) {
    error.value = (err as Error).message;
  }
}
watch(status, () => {
  items.value = null;
  resumed.value = null;
  void load();
}, { immediate: true });

const sorted = computed(() =>
  [...(items.value ?? [])].sort((a, b) => (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3) || b.createdAt.localeCompare(a.createdAt)),
);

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
  final_submission_approval: "Everything is prepared. Only you submit.",
  document_qa_failed: "The documents did not pass review within the revision limit.",
  sensitive_answer: "The form asks something only you should answer.",
  unknown_question: "The form asks something your verified facts do not settle.",
};
</script>

<template>
  <PageHeader title="Needs you" subtitle="The few things only you can do. Each item was opened by the system for a concrete reason. Done resumes the application where it stopped; your note goes into the audit log." />
  <div class="mb-4 flex rounded-lg border border-line bg-surface p-0.5 sm:inline-flex" role="tablist" aria-label="Status">
    <button v-for="s in (['open', 'resolved', 'dismissed'] as const)" :key="s" type="button" role="tab" :aria-selected="status === s" class="flex-1 rounded-md px-3 py-1.5 text-[13px] capitalize sm:flex-none" :class="status === s ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'" @click="status = s">{{ s }}</button>
  </div>
  <ErrorBanner :message="error ?? action.error.value" @retry="load" />
  <p v-if="resumed" class="mb-4 rounded-[10px] bg-ok-soft px-4 py-3 text-[13px] text-ok" role="status">{{ resumed }}</p>
  <SkeletonRows v-if="!items" :rows="3" />
  <EmptyState v-else-if="!sorted.length" :title="status === 'open' ? 'Nothing needs you right now' : `No ${status} items`" :body="status === 'open' ? 'When an application needs an answer or your submission, a run fails, or Claude needs signing in, it appears here.' : undefined" />
  <ul v-else class="space-y-3">
    <li v-for="item in sorted" :key="item.id" class="card p-4 sm:p-5">
      <div class="flex flex-wrap items-center gap-2">
        <UiPill :tone="item.priority === 'high' ? 'danger' : item.priority === 'normal' ? 'warn' : 'neutral'">{{ item.priority }}</UiPill>
        <UiPill>{{ humanize(item.kind) }}</UiPill>
        <span class="text-[12px] text-ink-3">{{ dateTime(item.createdAt) }}</span>
      </div>
      <h2 class="mt-2 text-[15px] font-semibold">{{ item.title }}</h2>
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

      <div v-if="item.status === 'open'" class="mt-4 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row">
        <input v-model="notes[item.id]" class="field flex-1" type="text" maxlength="1000" placeholder="Note (optional)" :aria-label="`Note for ${item.title}`" />
        <div class="flex gap-2">
          <button class="btn btn-primary" type="button" :disabled="action.pending.value" @click="close(item, 'resolve')">Done</button>
          <button class="btn" type="button" :disabled="action.pending.value" @click="close(item, 'dismiss')">Dismiss</button>
        </div>
      </div>
      <p v-else class="mt-3 text-[12.5px] text-ink-3">{{ humanize(item.status) }} {{ dateTime(item.resolvedAt) }}<span v-if="item.resolutionNote">: {{ item.resolutionNote }}</span></p>
    </li>
  </ul>
</template>
