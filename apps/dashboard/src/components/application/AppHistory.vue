<script setup lang="ts">
import type { ApplicationEventDto } from "@ra/shared/api-types";
import { computed } from "vue";
import { dateTime, humanize } from "../../lib/format";
import { statusLabel } from "../../lib/pipeline";

const props = defineProps<{ events: ApplicationEventDto[] }>();
const ordered = computed(() => [...props.events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));

function detailLines(details: Record<string, unknown> | null): string[] {
  if (!details) return [];
  return Object.entries(details)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .slice(0, 4)
    .map(([k, v]) => `${humanize(k)}: ${Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v)}`);
}
</script>

<template>
  <section class="card p-5" aria-labelledby="history-h">
    <h2 id="history-h" class="text-[15px] font-semibold">History</h2>
    <p v-if="!ordered.length" class="mt-2 text-[13px] text-ink-3">No events yet.</p>
    <ol v-else class="mt-3 border-l border-line pl-4">
      <li v-for="e in ordered" :key="e.id" class="relative pb-4 last:pb-0">
        <span class="absolute top-1.5 -left-[21px] h-2 w-2 rounded-full bg-line-strong" aria-hidden="true" />
        <p class="text-[13px] font-medium text-ink">{{ humanize(e.eventType) }}</p>
        <p v-if="e.toStatus" class="text-[12px] text-ink-2">
          <template v-if="e.fromStatus">{{ statusLabel(e.fromStatus) }} to </template>{{ statusLabel(e.toStatus) }}
        </p>
        <p v-for="line in detailLines(e.details)" :key="line" class="line-clamp-2 text-[12px] break-words text-ink-3">{{ line }}</p>
        <p class="text-[11.5px] text-ink-3">{{ humanize(e.actor) }} · {{ dateTime(e.createdAt) }}</p>
      </li>
    </ol>
  </section>
</template>
