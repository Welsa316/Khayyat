<script setup lang="ts">
import type { ApplicationDto } from "@ra/shared/api-types";
import RoutingPill from "./RoutingPill.vue";
import ScoreValue from "./ScoreValue.vue";
import UiPill from "./UiPill.vue";
import { relative } from "../lib/format";
import { applicationTone, statusLabel } from "../lib/pipeline";

defineProps<{ app: ApplicationDto; showStatus?: boolean }>();
</script>

<template>
  <RouterLink
    :to="`/applications/${app.id}`"
    class="card block p-3 transition-colors hover:border-line-strong"
    :aria-label="`${app.jobTitle} at ${app.employer}`"
  >
    <span class="block text-[13px] leading-snug font-medium text-ink">{{ app.jobTitle }}</span>
    <span class="block truncate text-[12px] text-ink-3">{{ app.employer }}</span>
    <span class="mt-2 flex flex-wrap items-center gap-1.5">
      <ScoreValue :score="app.qualificationScore" />
      <RoutingPill :routing="app.routing" />
      <UiPill v-if="showStatus" :tone="applicationTone(app.status)">{{ statusLabel(app.status) }}</UiPill>
      <UiPill v-if="app.isTest" tone="warn">test fixture</UiPill>
    </span>
    <span class="mt-2 block text-[12px] leading-relaxed text-ink-2">{{ app.nextStep }}</span>
    <span v-if="app.blockedReason" class="mt-1.5 block rounded-md bg-danger-soft px-2 py-1 text-[12px] leading-snug text-danger">{{ app.blockedReason }}</span>
    <span v-else-if="app.lastError" class="mt-1.5 block line-clamp-3 rounded-md bg-warn-soft px-2 py-1 text-[12px] leading-snug text-warn">{{ app.lastError }}</span>
    <span class="mt-2 block text-[11.5px] text-ink-3">Updated {{ relative(app.statusChangedAt) }}</span>
  </RouterLink>
</template>
