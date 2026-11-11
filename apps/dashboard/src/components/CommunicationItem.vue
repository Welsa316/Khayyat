<script setup lang="ts">
import type { CommunicationDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import UiPill from "./UiPill.vue";
import { dateTime, humanize } from "../lib/format";
import { statusLabel, type Tone } from "../lib/pipeline";

const props = defineProps<{ item: CommunicationDto; busy: boolean }>();
const emit = defineEmits<{ save: [body: string]; archive: [] }>();

const CLASS_TONE: Record<string, Tone> = {
  interview_invitation: "ok",
  positive_response: "ok",
  information_request: "warn",
  rejection: "danger",
  application_confirmation: "accent",
  recruiter_outreach: "accent",
  job_alert: "neutral",
  unrelated: "neutral",
  unclassified: "neutral",
};

const isDraft = computed(() => props.item.status === "draft");
const body = ref(props.item.body ?? "");
watch(() => props.item.body, (b) => (body.value = b ?? ""));
const dirty = computed(() => body.value !== (props.item.body ?? ""));
const expanded = ref(false);

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const extracted = computed(() => {
  const x = props.item.extracted ?? {};
  return {
    times: asList(x.proposedTimes),
    requests: asList(x.requestedItems),
    contact: typeof x.contactName === "string" ? x.contactName : null,
    deadline: typeof x.deadline === "string" ? x.deadline : null,
  };
});
const hasExtracted = computed(() => extracted.value.times.length || extracted.value.requests.length || extracted.value.contact || extracted.value.deadline);
</script>

<template>
  <li class="card p-4 sm:p-5">
    <div class="flex flex-wrap items-center gap-1.5">
      <UiPill v-if="isDraft" tone="warn">Draft reply</UiPill>
      <UiPill :tone="CLASS_TONE[item.classification] ?? 'neutral'">{{ item.classification === "unclassified" ? "Classifying" : humanize(item.classification) }}</UiPill>
      <UiPill v-if="item.classificationConfidence != null" mono>{{ Math.round(item.classificationConfidence * 100) }}% sure</UiPill>
      <UiPill v-if="item.status === 'archived'">Archived</UiPill>
      <span class="text-[12px] text-ink-3">{{ humanize(item.direction) }} · {{ dateTime(item.occurredAt) }}</span>
    </div>
    <p class="mt-2 text-[14px] font-semibold break-words">{{ item.subject || "No subject" }}</p>
    <p v-if="item.fromAddress" class="text-[12.5px] break-all text-ink-3">From {{ item.fromAddress }}</p>
    <p v-if="item.applicationId" class="mt-1 text-[13px]">
      <RouterLink :to="`/applications/${item.applicationId}`" class="text-accent hover:underline">{{ item.jobTitle ?? "Application" }}<span v-if="item.employer"> at {{ item.employer }}</span></RouterLink>
      <span v-if="item.suggestedStatus" class="text-ink-3"> · suggests {{ statusLabel(item.suggestedStatus).toLowerCase() }}</span>
    </p>

    <dl v-if="hasExtracted" class="mt-3 grid gap-x-4 gap-y-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[12.5px] sm:grid-cols-2">
      <div v-if="extracted.times.length"><dt class="label">Proposed times</dt><dd class="mt-0.5"><ul class="space-y-0.5 text-ink-2"><li v-for="t in extracted.times" :key="t">{{ t }}</li></ul></dd></div>
      <div v-if="extracted.requests.length"><dt class="label">They ask for</dt><dd class="mt-0.5"><ul class="space-y-0.5 text-ink-2"><li v-for="r in extracted.requests" :key="r">{{ r }}</li></ul></dd></div>
      <div v-if="extracted.contact"><dt class="label">Contact</dt><dd class="mt-0.5 text-ink-2">{{ extracted.contact }}</dd></div>
      <div v-if="extracted.deadline"><dt class="label">Deadline</dt><dd class="mt-0.5 text-ink-2">{{ extracted.deadline }}</dd></div>
    </dl>

    <template v-if="isDraft">
      <label class="mt-3 block"><span class="label">Draft body</span>
        <textarea v-model="body" class="field mt-1 w-full leading-relaxed" rows="8" maxlength="10000" />
      </label>
      <p class="mt-1.5 text-[12.5px] text-ink-3">Never sent automatically. Copy it into your email client.</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <button class="btn btn-primary" type="button" :disabled="!dirty || busy" @click="emit('save', body)">Save draft</button>
        <button class="btn" type="button" :disabled="busy" @click="emit('archive')">Archive</button>
      </div>
    </template>
    <template v-else-if="item.body">
      <p class="mt-3 text-[13px] leading-relaxed whitespace-pre-line break-words text-ink-2" :class="expanded ? '' : 'line-clamp-4'">{{ item.body }}</p>
      <button class="mt-1 text-[12.5px] font-medium text-accent hover:underline" type="button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? "Show less" : "Show the whole message" }}</button>
      <div v-if="item.status !== 'archived'" class="mt-2"><button class="btn btn-quiet h-7 px-2 text-[12px]" type="button" :disabled="busy" @click="emit('archive')">Archive</button></div>
    </template>
  </li>
</template>
