<script setup lang="ts">
import { ref } from "vue";
import type { ScreeningAnswer } from "@khayyat/shared";
import { api } from "../../lib/api";

const answers = defineModel<ScreeningAnswer[]>({ required: true });

const savedQuestions = ref<Set<string>>(new Set());

async function saveToLibrary(answer: ScreeningAnswer) {
  await api.post("/answers", { question: answer.question, answer: answer.answer, tags: [] });
  savedQuestions.value = new Set([...savedQuestions.value, answer.question]);
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <p class="text-xs text-stone-400">
      Free text — not mechanically fact-checked like the resume. Verify every claim before
      submitting.
    </p>
    <div v-for="answer in answers" :key="answer.question">
      <div class="flex items-baseline justify-between gap-3">
        <p class="text-sm font-medium text-stone-800">{{ answer.question }}</p>
        <button
          type="button"
          class="shrink-0 text-xs font-medium text-accent-700 hover:underline disabled:text-stone-300 disabled:no-underline"
          :disabled="savedQuestions.has(answer.question)"
          @click="saveToLibrary(answer)"
        >
          {{ savedQuestions.has(answer.question) ? "Saved ✓" : "Save to library" }}
        </button>
      </div>
      <textarea
        v-model="answer.answer"
        :rows="3"
        class="mt-1.5 w-full rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm leading-relaxed focus:border-accent-500 focus:bg-white focus:ring-1 focus:ring-accent-500 focus:outline-none"
      />
    </div>
  </div>
</template>
