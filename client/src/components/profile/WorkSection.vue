<script setup lang="ts">
import type { ResumeWork } from "@khayyat/shared";
import EntryControls from "../ui/EntryControls.vue";
import FieldInput from "../ui/FieldInput.vue";
import FieldTextarea from "../ui/FieldTextarea.vue";
import SectionCard from "../ui/SectionCard.vue";

const work = defineModel<ResumeWork[]>({ required: true });

function add() {
  work.value.push({ name: "", position: "", startDate: "", endDate: "", highlights: [] });
}

function remove(index: number) {
  work.value.splice(index, 1);
}

function move(index: number, direction: -1 | 1) {
  const target = index + direction;
  const [entry] = work.value.splice(index, 1);
  if (entry) work.value.splice(target, 0, entry);
}

function highlightsText(entry: ResumeWork): string {
  return (entry.highlights ?? []).join("\n");
}

function setHighlights(entry: ResumeWork, text: string) {
  entry.highlights = text
    .split("\n")
    .map((line) => line.replace(/^[-•]\s*/, "").trim())
    .filter(Boolean);
}
</script>

<template>
  <SectionCard title="Work experience" subtitle="Bullets here are what tailoring rewrites">
    <template #actions>
      <button
        type="button"
        class="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-50"
        @click="add"
      >
        + Add role
      </button>
    </template>

    <p v-if="work.length === 0" class="stitched rounded-md px-4 py-6 text-center text-sm text-stone-400">
      No roles yet. Add the jobs you have actually held.
    </p>

    <div v-else class="flex flex-col gap-6">
      <div
        v-for="(entry, index) in work"
        :key="index"
        class="rounded-md border border-stone-200 p-4"
      >
        <div class="flex items-start justify-between gap-4">
          <div class="grid flex-1 grid-cols-2 gap-3">
            <FieldInput v-model="entry.name" label="Company" placeholder="Acme GmbH" />
            <FieldInput v-model="entry.position" label="Title" placeholder="Senior Developer" />
            <FieldInput v-model="entry.startDate" label="Start" placeholder="2021-04" />
            <FieldInput v-model="entry.endDate" label="End" placeholder="empty = present" />
          </div>
          <EntryControls
            :index="index"
            :count="work.length"
            @remove="remove(index)"
            @move="(d) => move(index, d)"
          />
        </div>
        <div class="mt-3">
          <FieldTextarea
            label="Highlights"
            :rows="4"
            hint="One bullet per line. Real, verifiable claims only."
            placeholder="Built X that did Y, measured by Z"
            :model-value="highlightsText(entry)"
            @update:model-value="(text) => setHighlights(entry, text)"
          />
        </div>
      </div>
    </div>
  </SectionCard>
</template>
