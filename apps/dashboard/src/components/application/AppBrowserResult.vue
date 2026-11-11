<script setup lang="ts">
import type { BrowserResultDto } from "@ra/shared/api-types";
import UiPill from "../UiPill.vue";
import { dateTime, humanize } from "../../lib/format";
import { hostOf, isSafeExternalUrl } from "../../lib/pipeline";

defineProps<{ result: BrowserResultDto | null; approvedAt: string | null }>();
</script>

<template>
  <section class="card p-5" aria-labelledby="browser-h">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="browser-h" class="text-[15px] font-semibold">Browser preparation</h2>
      <span class="text-[12px] text-ink-3">{{ approvedAt ? `Approved ${dateTime(approvedAt)}` : "Not approved" }}</span>
    </div>
    <p v-if="!result" class="mt-2 text-[13px] text-ink-3">The browser has not filled this form. When approved, the Mac worker fills it and stops before Submit.</p>
    <template v-else>
      <div class="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
        <UiPill :tone="result.outcome === 'prepared' ? 'ok' : 'danger'">{{ humanize(result.outcome) }}</UiPill>
        <UiPill :tone="result.submitButtonFound ? 'ok' : 'warn'">{{ result.submitButtonFound ? "Submit button found" : "Submit button not found" }}</UiPill>
        <span v-if="result.at" class="text-[12px] text-ink-3">{{ dateTime(result.at) }}</span>
      </div>
      <p class="mt-2 text-[12.5px] text-ink-3">
        Last step: {{ result.lastCompletedStep }}
        <template v-if="isSafeExternalUrl(result.finalUrl)"> · stopped at <a :href="result.finalUrl" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">{{ hostOf(result.finalUrl) }}</a></template>
      </p>
      <div v-if="result.blocker" class="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
        <p class="font-medium">Blocked: {{ humanize(result.blocker.kind) }}</p>
        <p class="mt-0.5 leading-relaxed">{{ result.blocker.detail }}</p>
      </div>
      <div class="mt-4 grid gap-4 text-[12.5px] sm:grid-cols-3">
        <div>
          <h3 class="label">Filled <span class="num font-normal">({{ result.filled.length }})</span></h3>
          <ul class="mt-1 space-y-0.5 text-ink-2"><li v-for="f in result.filled" :key="f.fieldId">{{ f.label }}</li></ul>
        </div>
        <div>
          <h3 class="label">Skipped <span class="num font-normal">({{ result.skipped.length }})</span></h3>
          <ul class="mt-1 space-y-1 text-ink-2"><li v-for="f in result.skipped" :key="f.fieldId">{{ f.label }}<span class="block text-[11.5px] text-ink-3">{{ f.reason }}</span></li></ul>
        </div>
        <div>
          <h3 class="label">Uploaded <span class="num font-normal">({{ result.uploaded.length }})</span></h3>
          <ul class="mt-1 space-y-0.5 text-ink-2"><li v-for="f in result.uploaded" :key="f.fieldId" class="break-words">{{ f.file }}</li></ul>
        </div>
      </div>
      <figure v-if="result.screenshotPngBase64" class="mt-4">
        <img :src="`data:image/png;base64,${result.screenshotPngBase64}`" alt="Screenshot of the employer form after the browser filled it" class="w-full rounded-lg border border-line" loading="lazy" />
        <figcaption class="mt-1.5 text-[12px] text-ink-3">The form as the browser left it, before Submit.</figcaption>
      </figure>
    </template>
  </section>
</template>
