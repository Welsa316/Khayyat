<script setup lang="ts">
import type { ApplicationDetailDto } from "@ra/shared/api-types";
import UiPill from "../UiPill.vue";
import { dateTime, humanize } from "../../lib/format";

defineProps<{ tasks: ApplicationDetailDto["tasks"] }>();
const TONE: Record<string, "neutral" | "ok" | "warn" | "danger" | "accent"> = { succeeded: "ok", failed: "danger", leased: "accent", queued: "neutral", deferred: "warn", cancelled: "neutral" };
</script>

<template>
  <section class="card p-5" aria-labelledby="tasks-h">
    <h2 id="tasks-h" class="text-[15px] font-semibold">Agent tasks</h2>
    <p v-if="!tasks.length" class="mt-2 text-[13px] text-ink-3">No tasks yet.</p>
    <ul v-else class="mt-3 divide-y divide-line">
      <li v-for="t in tasks" :key="t.id" class="py-2.5 first:pt-0 last:pb-0 lg:grid lg:grid-cols-[minmax(0,1.2fr)_96px_72px_minmax(0,1fr)] lg:items-start lg:gap-3">
        <p class="text-[13px] font-medium">{{ humanize(t.kind) }}<span class="block text-[11.5px] font-normal text-ink-3">{{ dateTime(t.createdAt) }}<span v-if="t.finishedAt"> to {{ dateTime(t.finishedAt) }}</span></span></p>
        <p class="mt-1 lg:mt-0"><UiPill :tone="TONE[t.status] ?? 'neutral'">{{ humanize(t.status) }}</UiPill></p>
        <p class="mt-1 text-[12px] text-ink-3 lg:mt-0"><span class="num">{{ t.attempts }}</span> {{ t.attempts === 1 ? "attempt" : "attempts" }}</p>
        <div class="mt-1 min-w-0 text-[12px] lg:mt-0">
          <p class="num truncate text-ink-2">{{ t.model ?? "no model" }}</p>
          <p v-if="t.lastError" class="mt-0.5 line-clamp-3 break-words text-danger">{{ t.lastError }}</p>
        </div>
      </li>
    </ul>
  </section>
</template>
