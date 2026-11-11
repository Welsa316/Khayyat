<script setup lang="ts">
import type { FormFieldDto, FormPlanDto } from "@ra/shared/api-types";
import { computed, reactive } from "vue";
import ErrorBanner from "../ErrorBanner.vue";
import UiPill from "../UiPill.vue";
import { api } from "../../lib/api";
import { humanize } from "../../lib/format";
import { FIELD_STATUS_TONE, hostOf, isSafeExternalUrl } from "../../lib/pipeline";
import { useAction } from "../../lib/use-async";

const props = defineProps<{ applicationId: string; plan: FormPlanDto | null; canAnswer: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const action = useAction();
const drafts = reactive<Record<string, string>>({});

const EDITABLE = ["needs_human", "sensitive", "drafted"];
const STATUS_LABEL: Record<string, string> = { ready: "Ready", drafted: "Drafted", needs_human: "Needs you", sensitive: "Sensitive", unsupported: "Unsupported" };
const SOURCE_LABEL: Record<string, string> = { fact: "Verified fact", standing_answer: "Standing answer", document: "Document", drafted: "Drafted by agent", human: "You" };

const editable = (f: FormFieldDto) => props.canAnswer && EDITABLE.includes(f.status) && f.type !== "file";
const draftOf = (f: FormFieldDto) => drafts[f.id] ?? f.value ?? "";
function setDraft(f: FormFieldDto, value: string) {
  drafts[f.id] = value;
}
const changed = computed(() => (props.plan?.fields ?? []).filter((f) => drafts[f.id] !== undefined && drafts[f.id] !== (f.value ?? "")));
const openCount = computed(() => (props.plan?.fields ?? []).filter((f) => f.status === "needs_human" || f.status === "sensitive").length);

async function save() {
  const body = Object.fromEntries(changed.value.map((f) => [f.id, drafts[f.id]!.trim() === "" ? null : drafts[f.id]!]));
  const ok = await action.run(() => api.patch(`/applications/${props.applicationId}/answers`, body));
  if (ok !== undefined) {
    for (const f of changed.value) delete drafts[f.id];
    emit("changed");
  }
}
</script>

<template>
  <section class="card p-5" aria-labelledby="form-h">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 id="form-h" class="text-[15px] font-semibold">Application form</h2>
        <p v-if="plan" class="mt-1 text-[12.5px] text-ink-3">
          {{ humanize(plan.adapter) }} form
          <template v-if="isSafeExternalUrl(plan.applicationUrl)"> at <a :href="plan.applicationUrl" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">{{ hostOf(plan.applicationUrl) }}</a></template>
          · {{ plan.inspected ? "inspected" : "not inspected" }}<span v-if="openCount"> · <span class="num">{{ openCount }}</span> {{ openCount === 1 ? "answer needs" : "answers need" }} you</span>
        </p>
      </div>
      <button v-if="canAnswer && plan" class="btn btn-primary" type="button" :disabled="!changed.length || action.pending.value" @click="save">
        {{ action.pending.value ? "Saving" : changed.length ? `Save ${changed.length} ${changed.length === 1 ? "answer" : "answers"}` : "Save answers" }}
      </button>
    </div>
    <p v-if="!plan" class="mt-2 text-[13px] text-ink-3">The form has not been inspected yet. That happens after the documents pass QA.</p>
    <template v-else>
      <p v-if="plan.inspectionNote" class="mt-2 text-[12.5px] leading-relaxed text-ink-2">{{ plan.inspectionNote }}</p>
      <ErrorBanner :message="action.error.value" class="mt-3" />
      <div class="mt-3 hidden gap-3 border-b border-line px-1 pb-2 lg:grid lg:grid-cols-[minmax(0,1.1fr)_104px_minmax(0,1.6fr)_120px]" aria-hidden="true">
        <span class="label">Field</span><span class="label">Status</span><span class="label">Value</span><span class="label">Source</span>
      </div>
      <ul class="divide-y divide-line">
        <li v-for="f in plan.fields" :key="f.id" class="grid gap-x-3 gap-y-1.5 px-1 py-3 lg:grid-cols-[minmax(0,1.1fr)_104px_minmax(0,1.6fr)_120px] lg:items-start">
          <div class="min-w-0">
            <p class="text-[13px] font-medium text-ink">{{ f.label }}<span v-if="f.required" class="text-danger" aria-label="required"> *</span></p>
            <p class="text-[11.5px] text-ink-3">{{ humanize(f.type) }}</p>
          </div>
          <div><UiPill :tone="FIELD_STATUS_TONE[f.status] ?? 'neutral'">{{ STATUS_LABEL[f.status] ?? humanize(f.status) }}</UiPill></div>
          <div class="min-w-0 text-[13px]">
            <template v-if="editable(f)">
              <select v-if="f.options.length" class="field w-full" :value="draftOf(f)" :aria-label="`Answer for ${f.label}`" @change="setDraft(f, ($event.target as HTMLSelectElement).value)">
                <option value="">Choose an answer</option>
                <option v-for="o in f.options" :key="o" :value="o">{{ o }}</option>
              </select>
              <textarea v-else-if="f.type === 'textarea'" class="field w-full" rows="3" :value="draftOf(f)" :aria-label="`Answer for ${f.label}`" @input="setDraft(f, ($event.target as HTMLTextAreaElement).value)" />
              <input v-else class="field w-full" type="text" :value="draftOf(f)" :aria-label="`Answer for ${f.label}`" @input="setDraft(f, ($event.target as HTMLInputElement).value)" />
            </template>
            <p v-else-if="f.value" class="break-words whitespace-pre-line text-ink-2">{{ f.value }}</p>
            <p v-else class="text-ink-3">No value</p>
            <p v-if="f.note" class="mt-1 text-[11.5px] leading-snug text-ink-3">{{ f.note }}</p>
          </div>
          <p class="text-[12px] text-ink-3">{{ SOURCE_LABEL[f.answerSource] ?? humanize(f.answerSource) }}<span v-if="f.factKeys.length" class="num block truncate text-[11px]" :title="f.factKeys.join(', ')">{{ f.factKeys.join(", ") }}</span></p>
        </li>
      </ul>
    </template>
  </section>
</template>
