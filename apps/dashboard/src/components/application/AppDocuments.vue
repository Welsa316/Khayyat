<script setup lang="ts">
import type { DocumentDto } from "@ra/shared/api-types";
import { computed } from "vue";
import UiPill from "../UiPill.vue";
import { dateTime, humanize } from "../../lib/format";
import { docLabel, documentHtml, documentPdf, QA_TONE } from "../../lib/pipeline";

const props = defineProps<{ documents: DocumentDto[] }>();
const sorted = computed(() =>
  [...props.documents].sort((a, b) => (a.kind === b.kind ? b.version - a.version : a.kind === "resume" ? -1 : b.kind === "resume" ? 1 : a.kind.localeCompare(b.kind))),
);
</script>

<template>
  <section class="card p-5" aria-labelledby="docs-h">
    <h2 id="docs-h" class="text-[15px] font-semibold">Documents</h2>
    <p v-if="!documents.length" class="mt-2 text-[13px] text-ink-3">No documents yet. The resume and cover letter are written after the employer research finishes.</p>
    <ul v-else class="mt-3 divide-y divide-line">
      <li v-for="d in sorted" :key="d.id" class="py-3 first:pt-0 last:pb-0" :class="d.qaStatus === 'superseded' ? 'opacity-70' : ''">
        <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div class="min-w-0">
            <p class="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
              {{ docLabel(d.kind) }} <span class="num text-ink-3">v{{ d.version }}</span>
              <UiPill :tone="QA_TONE[d.qaStatus] ?? 'neutral'">QA {{ humanize(d.qaStatus).toLowerCase() }}</UiPill>
            </p>
            <p class="mt-1 text-[12px] text-ink-3">
              {{ d.modelUsed ?? "model not recorded" }}
              <span v-if="d.profileVersion != null"> · profile v<span class="num">{{ d.profileVersion }}</span></span>
              <span v-if="d.pageCount != null"> · <span class="num">{{ d.pageCount }}</span> {{ d.pageCount === 1 ? "page" : "pages" }}</span>
              · {{ dateTime(d.createdAt) }}
            </p>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <template v-if="d.hasPdf">
              <a :href="documentPdf(d.id)" target="_blank" rel="noopener" class="btn h-7 px-2 text-[12px]" :aria-label="`View ${docLabel(d.kind)} version ${d.version} PDF`">View PDF</a>
              <a :href="documentPdf(d.id, true)" class="btn h-7 px-2 text-[12px]" :aria-label="`Download ${docLabel(d.kind)} version ${d.version} PDF`">Download</a>
            </template>
            <a :href="documentHtml(d.id)" target="_blank" rel="noopener" class="btn btn-quiet h-7 px-2 text-[12px]" :aria-label="`View ${docLabel(d.kind)} version ${d.version} as HTML`">HTML</a>
          </div>
        </div>
      </li>
    </ul>
  </section>
</template>
