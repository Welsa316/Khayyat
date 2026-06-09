<script setup lang="ts">
import type { JsonResume, ResumeWork } from "@khayyat/shared";

const resume = defineModel<JsonResume>({ required: true });

function highlightsText(entry: ResumeWork): string {
  return (entry.highlights ?? []).join("\n");
}

function setHighlights(entry: ResumeWork, text: string) {
  entry.highlights = text
    .split("\n")
    .map((line) => line.replace(/^[-•]\s*/, "").trim())
    .filter(Boolean);
}

function dates(entry: ResumeWork): string {
  const start = entry.startDate || "?";
  const end = entry.endDate || "present";
  return `${start} — ${end}`;
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <p class="text-xs text-stone-400">
      Reordered and rephrased bullets only — employers, titles, and dates always come straight
      from your profile. Edit any bullet inline.
    </p>
    <div
      v-for="(entry, index) in resume.work ?? []"
      :key="index"
      class="rounded-md border border-stone-200 p-4"
    >
      <div class="flex items-baseline justify-between gap-3">
        <p class="text-sm font-medium text-stone-900">
          {{ entry.position || "Role" }}
          <span class="font-normal text-stone-500"> · {{ entry.name || "Company" }}</span>
        </p>
        <span class="shrink-0 text-xs text-stone-400">{{ dates(entry) }}</span>
      </div>
      <textarea
        :rows="Math.max(2, (entry.highlights ?? []).length + 1)"
        :value="highlightsText(entry)"
        class="mt-2 w-full rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm leading-relaxed focus:border-accent-500 focus:bg-white focus:ring-1 focus:ring-accent-500 focus:outline-none"
        @input="setHighlights(entry, ($event.target as HTMLTextAreaElement).value)"
      />
    </div>
    <p class="text-xs text-stone-400">
      Skills, education, projects, and basics are unchanged from the master profile.
    </p>
  </div>
</template>
