<script setup lang="ts">
import type { JsonResume } from "@khayyat/shared";
import EntryControls from "../ui/EntryControls.vue";
import FieldInput from "../ui/FieldInput.vue";
import SectionCard from "../ui/SectionCard.vue";

type Education = NonNullable<JsonResume["education"]>[number];

const education = defineModel<Education[]>({ required: true });

function add() {
  education.value.push({ institution: "", area: "", studyType: "", startDate: "", endDate: "" });
}

function remove(index: number) {
  education.value.splice(index, 1);
}

function move(index: number, direction: -1 | 1) {
  const target = index + direction;
  const [entry] = education.value.splice(index, 1);
  if (entry) education.value.splice(target, 0, entry);
}
</script>

<template>
  <SectionCard title="Education">
    <template #actions>
      <button
        type="button"
        class="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-50"
        @click="add"
      >
        + Add entry
      </button>
    </template>

    <p
      v-if="education.length === 0"
      class="stitched rounded-md px-4 py-6 text-center text-sm text-stone-400"
    >
      No education entries.
    </p>

    <div v-else class="flex flex-col gap-4">
      <div
        v-for="(entry, index) in education"
        :key="index"
        class="flex items-start justify-between gap-4 rounded-md border border-stone-200 p-4"
      >
        <div class="grid flex-1 grid-cols-2 gap-3">
          <FieldInput v-model="entry.institution" label="Institution" placeholder="TU Berlin" />
          <FieldInput v-model="entry.area" label="Field" placeholder="Computer Science" />
          <FieldInput v-model="entry.studyType" label="Degree" placeholder="B.Sc." />
          <div class="grid grid-cols-2 gap-2">
            <FieldInput v-model="entry.startDate" label="Start" placeholder="2014" />
            <FieldInput v-model="entry.endDate" label="End" placeholder="2018" />
          </div>
        </div>
        <EntryControls
          :index="index"
          :count="education.length"
          @remove="remove(index)"
          @move="(d) => move(index, d)"
        />
      </div>
    </div>
  </SectionCard>
</template>
