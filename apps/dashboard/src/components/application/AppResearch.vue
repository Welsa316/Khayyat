<script setup lang="ts">
import type { ResearchDto } from "@ra/shared/api-types";
import UiPill from "../UiPill.vue";
import { dateTime, humanize } from "../../lib/format";
import { hostOf, isSafeExternalUrl, LEGITIMACY_TONE } from "../../lib/pipeline";

defineProps<{ research: ResearchDto | null }>();
</script>

<template>
  <section class="card p-5" aria-labelledby="research-h">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="research-h" class="text-[15px] font-semibold">Employer research</h2>
      <span v-if="research" class="text-[12px] text-ink-3">{{ research.modelUsed ?? "model not recorded" }} · {{ dateTime(research.researchedAt) }}</span>
    </div>
    <p v-if="!research" class="mt-2 text-[13px] text-ink-3">No research brief yet. It is written before any document, from public sources only.</p>
    <template v-else>
      <p class="mt-3 text-[13.5px] leading-relaxed text-ink">{{ research.summary }}</p>
      <dl class="mt-4 grid gap-x-4 gap-y-3 text-[13px] sm:grid-cols-3">
        <div><dt class="label">Legitimacy</dt><dd class="mt-1"><UiPill :tone="LEGITIMACY_TONE[research.legitimacy] ?? 'neutral'">{{ humanize(research.legitimacy) }}</UiPill></dd></div>
        <div><dt class="label">Industry</dt><dd class="mt-1 text-ink-2">{{ research.industry ?? "Not stated" }}</dd></div>
        <div><dt class="label">Size</dt><dd class="mt-1 text-ink-2">{{ research.sizeEstimate ?? "Not stated" }}</dd></div>
      </dl>
      <div class="mt-4 grid gap-4 text-[12.5px] lg:grid-cols-2">
        <div v-if="research.legitimacySignals.length">
          <h3 class="label">Legitimacy signals</h3>
          <ul class="mt-1 list-disc space-y-0.5 pl-4 text-ink-2"><li v-for="s in research.legitimacySignals" :key="s">{{ s }}</li></ul>
        </div>
        <div v-if="research.stabilitySignals.length">
          <h3 class="label">Stability signals</h3>
          <ul class="mt-1 list-disc space-y-0.5 pl-4 text-ink-2"><li v-for="s in research.stabilitySignals" :key="s">{{ s }}</li></ul>
        </div>
        <div v-if="research.benefitsNotes">
          <h3 class="label">Benefits</h3>
          <p class="mt-1 leading-relaxed text-ink-2">{{ research.benefitsNotes }}</p>
        </div>
        <div v-if="research.applicationProcessNotes">
          <h3 class="label">Application process</h3>
          <p class="mt-1 leading-relaxed text-ink-2">{{ research.applicationProcessNotes }}</p>
        </div>
        <div v-if="research.talkingPoints.length">
          <h3 class="label">Talking points</h3>
          <ul class="mt-1 list-disc space-y-0.5 pl-4 text-ink-2"><li v-for="s in research.talkingPoints" :key="s">{{ s }}</li></ul>
        </div>
        <div v-if="research.redFlags.length">
          <h3 class="label text-danger">Red flags</h3>
          <ul class="mt-1 list-disc space-y-0.5 pl-4 text-ink-2"><li v-for="s in research.redFlags" :key="s">{{ s }}</li></ul>
        </div>
      </div>
      <div v-if="research.sources.length" class="mt-4 border-t border-line pt-3">
        <h3 class="label">Sources</h3>
        <ul class="mt-1.5 space-y-1 text-[12.5px]">
          <li v-for="s in research.sources" :key="s.url" class="min-w-0 truncate">
            <a v-if="isSafeExternalUrl(s.url)" :href="s.url" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">{{ s.title || hostOf(s.url) }}</a>
            <span v-else class="text-ink-2">{{ s.title || s.url }}</span>
            <span class="text-ink-3"> · {{ hostOf(s.url) }}</span>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>
