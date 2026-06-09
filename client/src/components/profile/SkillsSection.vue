<script setup lang="ts">
import type { ResumeSkill } from "@khayyat/shared";
import EntryControls from "../ui/EntryControls.vue";
import FieldInput from "../ui/FieldInput.vue";
import SectionCard from "../ui/SectionCard.vue";

const skills = defineModel<ResumeSkill[]>({ required: true });

function add() {
  skills.value.push({ name: "", keywords: [] });
}

function remove(index: number) {
  skills.value.splice(index, 1);
}

function move(index: number, direction: -1 | 1) {
  const target = index + direction;
  const [entry] = skills.value.splice(index, 1);
  if (entry) skills.value.splice(target, 0, entry);
}

function keywordsText(entry: ResumeSkill): string {
  return (entry.keywords ?? []).join(", ");
}

function setKeywords(entry: ResumeSkill, text: string) {
  entry.keywords = text
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}
</script>

<template>
  <SectionCard title="Skills" subtitle="Groups with comma-separated keywords">
    <template #actions>
      <button
        type="button"
        class="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-50"
        @click="add"
      >
        + Add group
      </button>
    </template>

    <p v-if="skills.length === 0" class="stitched rounded-md px-4 py-6 text-center text-sm text-stone-400">
      No skill groups yet — e.g. “Frontend: Vue 3, Tailwind, Vite”.
    </p>

    <div v-else class="flex flex-col gap-3">
      <div
        v-for="(entry, index) in skills"
        :key="index"
        class="flex items-end gap-3 rounded-md border border-stone-200 p-3"
      >
        <div class="w-44 shrink-0">
          <FieldInput v-model="entry.name" label="Group" placeholder="Frontend" />
        </div>
        <div class="flex-1">
          <FieldInput
            label="Keywords"
            placeholder="Vue 3, TypeScript, Tailwind"
            :model-value="keywordsText(entry)"
            @update:model-value="(text) => setKeywords(entry, text)"
          />
        </div>
        <div class="pb-1">
          <EntryControls
            :index="index"
            :count="skills.length"
            @remove="remove(index)"
            @move="(d) => move(index, d)"
          />
        </div>
      </div>
    </div>
  </SectionCard>
</template>
