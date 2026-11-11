<script setup lang="ts">
import type { QaFindingDto, QaReviewDto } from "@ra/shared/api-types";
import { computed } from "vue";
import UiPill from "../UiPill.vue";
import { dateTime, humanize } from "../../lib/format";
import { docLabel, QA_TONE, SEVERITY_ORDER, SEVERITY_TONE } from "../../lib/pipeline";

const props = defineProps<{ reviews: QaReviewDto[] }>();
const latest = computed(() => [...props.reviews].sort((a, b) => b.revision - a.revision || b.createdAt.localeCompare(a.createdAt))[0] ?? null);

type Finding = QaFindingDto & { origin: "Rule check" | "Model review" };
const groups = computed(() => {
  const r = latest.value;
  if (!r) return [];
  const all: Finding[] = [
    ...r.deterministicFindings.map((f) => ({ ...f, origin: "Rule check" as const })),
    ...r.modelFindings.map((f) => ({ ...f, origin: "Model review" as const })),
  ];
  const order = [...SEVERITY_ORDER, ...new Set(all.map((f) => f.severity).filter((s) => !SEVERITY_ORDER.includes(s)))];
  return order.map((severity) => ({ severity, items: all.filter((f) => f.severity === severity) })).filter((g) => g.items.length);
});
</script>

<template>
  <section class="card p-5" aria-labelledby="qa-h">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="qa-h" class="text-[15px] font-semibold">Quality review</h2>
      <span v-if="latest" class="text-[12px] text-ink-3">revision <span class="num">{{ latest.revision }}</span> · {{ latest.reviewerModel ?? "rule checks only" }} · {{ dateTime(latest.createdAt) }}</span>
    </div>
    <p v-if="!latest" class="mt-2 text-[13px] text-ink-3">Not reviewed yet. Rule checks run first, then a model reviews the package against your verified facts.</p>
    <template v-else>
      <p class="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
        <UiPill :tone="QA_TONE[latest.verdict] ?? 'neutral'">{{ humanize(latest.verdict) }}</UiPill>
        <span class="text-ink-3"><span class="num">{{ latest.deterministicFindings.length }}</span> rule findings · <span class="num">{{ latest.modelFindings.length }}</span> model findings</span>
        <span v-if="reviews.length > 1" class="text-ink-3">· <span class="num">{{ reviews.length - 1 }}</span> earlier {{ reviews.length === 2 ? "review" : "reviews" }}</span>
      </p>
      <p v-if="!groups.length" class="mt-3 text-[13px] text-ink-2">No findings in this review.</p>
      <div v-for="g in groups" :key="g.severity" class="mt-4">
        <h3 class="label">{{ humanize(g.severity) }} <span class="num font-normal">({{ g.items.length }})</span></h3>
        <ul class="mt-2 space-y-2">
          <li v-for="(f, i) in g.items" :key="i" class="rounded-lg border border-line px-3 py-2 text-[13px]">
            <div class="flex flex-wrap items-center gap-1.5">
              <UiPill :tone="SEVERITY_TONE[f.severity] ?? 'neutral'">{{ f.severity }}</UiPill>
              <UiPill>{{ f.origin }}</UiPill>
              <span class="text-[12px] text-ink-3">{{ docLabel(f.document) }}<span v-if="f.location"> · {{ f.location }}</span> · {{ humanize(f.check) }}</span>
            </div>
            <p class="mt-1.5 leading-relaxed text-ink">{{ f.issue }}</p>
            <p v-if="f.fix" class="mt-1 text-[12.5px] leading-relaxed text-ink-3">Fix: {{ f.fix }}</p>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>
