<script setup lang="ts">
import type { CandidateFactDto } from "@ra/shared/api-types";
import { ref } from "vue";
import UiPill from "./UiPill.vue";
import { dateOnly, humanize } from "../lib/format";
import { FACT_STATUS_TONE } from "../lib/pipeline";

const props = defineProps<{ fact: CandidateFactDto; busy: boolean }>();
const emit = defineEmits<{ patch: [body: Record<string, unknown>]; remove: [] }>();

const editing = ref(false);
const statement = ref("");
const confirmingDelete = ref(false);

function startEdit() {
  statement.value = props.fact.statement;
  editing.value = true;
}
function saveEdit() {
  const text = statement.value.trim();
  if (text && text !== props.fact.statement) emit("patch", { statement: text });
  editing.value = false;
}
</script>

<template>
  <li class="px-4 py-3.5">
    <div class="flex flex-wrap items-center gap-1.5">
      <UiPill :tone="FACT_STATUS_TONE[fact.status] ?? 'neutral'">{{ humanize(fact.status) }}</UiPill>
      <UiPill v-if="fact.prohibited" tone="danger">Prohibited claim</UiPill>
      <UiPill v-if="!fact.resumeSafe" tone="warn">Not for documents</UiPill>
      <UiPill v-if="fact.humanEdited" tone="accent">Edited by Walid</UiPill>
      <UiPill v-for="l in fact.evidenceLabels" :key="l">{{ l }}</UiPill>
    </div>
    <p class="mt-1.5 text-[12px] text-ink-3">
      <span class="num">{{ fact.key }}</span>
      <span v-if="fact.subject"> · {{ fact.subject }}</span>
      <span v-if="fact.periodText"> · {{ fact.periodText }}</span>
    </p>
    <form v-if="editing" class="mt-2 space-y-2" @submit.prevent="saveEdit">
      <label class="block"><span class="sr-only">Statement for {{ fact.key }}</span>
        <textarea v-model="statement" class="field w-full" rows="3" maxlength="2000" required />
      </label>
      <p class="text-[12px] text-ink-3">Editing a statement creates a new profile version. Documents already written keep the version they cited.</p>
      <div class="flex gap-2">
        <button class="btn btn-primary" type="submit" :disabled="busy || !statement.trim()">Save statement</button>
        <button class="btn btn-quiet" type="button" @click="editing = false">Cancel</button>
      </div>
    </form>
    <p v-else class="mt-1 text-[13.5px] leading-relaxed text-ink">{{ fact.statement }}</p>
    <div v-if="!editing" class="mt-2.5 flex flex-wrap items-center gap-1.5">
      <button class="btn h-7 px-2 text-[12px]" type="button" :disabled="busy" @click="startEdit">Edit</button>
      <button v-if="fact.status !== 'confirmed'" class="btn h-7 px-2 text-[12px]" type="button" :disabled="busy" @click="emit('patch', { status: 'confirmed' })">Verify</button>
      <button v-if="fact.status !== 'unverified'" class="btn h-7 px-2 text-[12px]" type="button" :disabled="busy" @click="emit('patch', { status: 'unverified' })">Mark unverified</button>
      <template v-if="confirmingDelete">
        <button class="btn btn-danger h-7 px-2 text-[12px]" type="button" :disabled="busy" @click="emit('remove'); confirmingDelete = false">Confirm delete</button>
        <button class="btn btn-quiet h-7 px-2 text-[12px]" type="button" @click="confirmingDelete = false">Keep</button>
      </template>
      <button v-else class="btn btn-quiet h-7 px-2 text-[12px]" type="button" :aria-label="`Delete fact ${fact.key}`" @click="confirmingDelete = true">Delete</button>
      <span class="ml-auto text-[11.5px] text-ink-3">{{ humanize(fact.source) }}<span v-if="fact.verifiedAt"> · verified {{ dateOnly(fact.verifiedAt) }}</span></span>
    </div>
  </li>
</template>
