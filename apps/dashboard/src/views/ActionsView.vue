<script setup lang="ts">
import type { HumanActionDto } from "@ra/shared/api-types";
import { ref, watch } from "vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, humanize } from "../lib/format";
import { useAction } from "../lib/use-async";

const status = ref<"open" | "resolved" | "dismissed">("open");
const items = ref<HumanActionDto[] | null>(null);
const error = ref<string | null>(null);
const notes = ref<Record<string, string>>({});
const action = useAction();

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
  void load();
}, { immediate: true });

async function close(item: HumanActionDto, verb: "resolve" | "dismiss") {
  await action.run(() => api.post(`/human-actions/${item.id}/${verb}`, { note: notes.value[item.id] || undefined }));
  await load();
}

const KIND_HELP: Record<string, string> = {
  auth_required: "Agent work is paused until this is fixed.",
  usage_limit: "Clears itself when the limit resets.",
  verify_information: "Check these before you spend time applying.",
  task_failed: "The system gave up after its retries.",
  source_failing: "A job board stopped responding.",
};
</script>

<template>
  <PageHeader title="Needs you" subtitle="The few things only you can do. Everything here was opened by the system for a concrete reason; resolving it records your note in the audit log." />
  <div class="mb-4 flex rounded-lg border border-line bg-surface p-0.5 sm:inline-flex" role="tablist" aria-label="Status">
    <button v-for="s in (['open', 'resolved', 'dismissed'] as const)" :key="s" type="button" role="tab" :aria-selected="status === s" class="flex-1 rounded-md px-3 py-1.5 text-[13px] capitalize sm:flex-none" :class="status === s ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'" @click="status = s">{{ s }}</button>
  </div>
  <ErrorBanner :message="error ?? action.error.value" @retry="load" />
  <SkeletonRows v-if="!items" :rows="3" />
  <EmptyState v-else-if="!items.length" :title="status === 'open' ? 'Nothing needs you right now' : `No ${status} items`" :body="status === 'open' ? 'When a role needs verification, a run fails, or Claude needs signing in, it appears here.' : undefined" />
  <ul v-else class="space-y-3">
    <li v-for="item in items" :key="item.id" class="card p-4 sm:p-5">
      <div class="flex flex-wrap items-center gap-2">
        <UiPill :tone="item.priority === 'high' ? 'danger' : item.priority === 'normal' ? 'warn' : 'neutral'">{{ item.priority }}</UiPill>
        <UiPill>{{ humanize(item.kind) }}</UiPill>
        <span class="text-[12px] text-ink-3">{{ dateTime(item.createdAt) }}</span>
      </div>
      <h2 class="mt-2 text-[15px] font-semibold">{{ item.title }}</h2>
      <p v-if="KIND_HELP[item.kind]" class="text-[12.5px] text-ink-3">{{ KIND_HELP[item.kind] }}</p>
      <p class="mt-2 text-[13.5px] leading-relaxed whitespace-pre-line text-ink-2">{{ item.detail }}</p>
      <p v-if="item.jobId" class="mt-2 text-[13px]"><RouterLink :to="`/jobs/${item.jobId}`" class="text-accent hover:underline">Open the role →</RouterLink></p>
      <div v-if="item.status === 'open'" class="mt-4 flex flex-col gap-2 sm:flex-row">
        <input v-model="notes[item.id]" class="field flex-1" type="text" placeholder="Note (optional)" :aria-label="`Note for ${item.title}`" />
        <div class="flex gap-2">
          <button class="btn btn-primary" type="button" :disabled="action.pending.value" @click="close(item, 'resolve')">Resolved</button>
          <button class="btn" type="button" :disabled="action.pending.value" @click="close(item, 'dismiss')">Dismiss</button>
        </div>
      </div>
      <p v-else class="mt-3 text-[12.5px] text-ink-3">{{ humanize(item.status) }} {{ dateTime(item.resolvedAt) }}<span v-if="item.resolutionNote"> — {{ item.resolutionNote }}</span></p>
    </li>
  </ul>
</template>
