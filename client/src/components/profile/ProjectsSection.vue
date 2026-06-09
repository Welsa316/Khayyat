<script setup lang="ts">
import type { JsonResume } from "@khayyat/shared";
import EntryControls from "../ui/EntryControls.vue";
import FieldInput from "../ui/FieldInput.vue";
import FieldTextarea from "../ui/FieldTextarea.vue";
import SectionCard from "../ui/SectionCard.vue";

type Project = NonNullable<JsonResume["projects"]>[number];

const projects = defineModel<Project[]>({ required: true });

function add() {
  projects.value.push({ name: "", description: "", highlights: [], keywords: [] });
}

function remove(index: number) {
  projects.value.splice(index, 1);
}

function move(index: number, direction: -1 | 1) {
  const target = index + direction;
  const [entry] = projects.value.splice(index, 1);
  if (entry) projects.value.splice(target, 0, entry);
}

function highlightsText(entry: Project): string {
  return (entry.highlights ?? []).join("\n");
}

function setHighlights(entry: Project, text: string) {
  entry.highlights = text
    .split("\n")
    .map((line) => line.replace(/^[-•]\s*/, "").trim())
    .filter(Boolean);
}

function keywordsText(entry: Project): string {
  return (entry.keywords ?? []).join(", ");
}

function setKeywords(entry: Project, text: string) {
  entry.keywords = text
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}
</script>

<template>
  <SectionCard title="Projects" subtitle="Side projects and open source count too">
    <template #actions>
      <button
        type="button"
        class="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-50"
        @click="add"
      >
        + Add project
      </button>
    </template>

    <p
      v-if="projects.length === 0"
      class="stitched rounded-md px-4 py-6 text-center text-sm text-stone-400"
    >
      No projects yet.
    </p>

    <div v-else class="flex flex-col gap-4">
      <div
        v-for="(entry, index) in projects"
        :key="index"
        class="rounded-md border border-stone-200 p-4"
      >
        <div class="flex items-start justify-between gap-4">
          <div class="grid flex-1 grid-cols-2 gap-3">
            <FieldInput v-model="entry.name" label="Name" placeholder="khayyat" />
            <FieldInput v-model="entry.url" label="URL" placeholder="https://github.com/…" />
          </div>
          <EntryControls
            :index="index"
            :count="projects.length"
            @remove="remove(index)"
            @move="(d) => move(index, d)"
          />
        </div>
        <div class="mt-3 flex flex-col gap-3">
          <FieldInput
            v-model="entry.description"
            label="Description"
            placeholder="One sentence on what it is"
          />
          <FieldTextarea
            label="Highlights"
            :rows="3"
            hint="One bullet per line."
            :model-value="highlightsText(entry)"
            @update:model-value="(text) => setHighlights(entry, text)"
          />
          <FieldInput
            label="Keywords"
            placeholder="Vue, Express, Ollama"
            :model-value="keywordsText(entry)"
            @update:model-value="(text) => setKeywords(entry, text)"
          />
        </div>
      </div>
    </div>
  </SectionCard>
</template>
