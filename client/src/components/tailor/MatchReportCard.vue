<script setup lang="ts">
import { computed } from "vue";
import type { MatchReport } from "@khayyat/shared";

const props = defineProps<{ report: MatchReport }>();

const scoreColor = computed(() => {
  if (props.report.score >= 75) return "text-accent-700";
  if (props.report.score >= 50) return "text-amber-600";
  return "text-red-600";
});

const ringStyle = computed(() => {
  const pct = Math.max(0, Math.min(100, props.report.score));
  return {
    background: `conic-gradient(currentColor ${pct * 3.6}deg, var(--color-stone-200) 0deg)`,
  };
});
</script>

<template>
  <div class="flex gap-6">
    <div class="flex shrink-0 flex-col items-center gap-1">
      <div
        class="flex h-20 w-20 items-center justify-center rounded-full"
        :class="scoreColor"
        :style="ringStyle"
      >
        <div class="flex h-16 w-16 items-center justify-center rounded-full bg-white">
          <span class="font-display text-xl font-semibold">{{ report.score }}</span>
        </div>
      </div>
      <span class="text-[10px] font-medium tracking-wide text-stone-400 uppercase">match</span>
    </div>

    <div class="min-w-0 flex-1">
      <div v-if="report.matchedKeywords.length">
        <h3 class="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">Matched</h3>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <span
            v-for="kw in report.matchedKeywords"
            :key="kw"
            class="rounded-full bg-accent-100 px-2 py-0.5 text-xs font-medium text-accent-800"
          >
            {{ kw }}
          </span>
        </div>
      </div>

      <div v-if="report.missingKeywords.length" class="mt-3">
        <h3 class="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">Missing</h3>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <span
            v-for="kw in report.missingKeywords"
            :key="kw"
            class="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700"
          >
            {{ kw }}
          </span>
        </div>
      </div>

      <div v-if="report.gaps.length" class="mt-3">
        <h3 class="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">Gaps</h3>
        <ul class="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-sm text-stone-700">
          <li v-for="(gap, i) in report.gaps" :key="i">{{ gap }}</li>
        </ul>
      </div>

      <div v-if="report.suggestions.length" class="mt-3">
        <h3 class="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
          Honest improvements
        </h3>
        <ul class="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-sm text-stone-700">
          <li v-for="(s, i) in report.suggestions" :key="i">{{ s }}</li>
        </ul>
      </div>
    </div>
  </div>
</template>
