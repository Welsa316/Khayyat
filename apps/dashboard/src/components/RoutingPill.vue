<script setup lang="ts">
import UiPill from "./UiPill.vue";
import { ROUTING_LABEL, ROUTING_TONE } from "../lib/pipeline";

defineProps<{ routing: string | null }>();
</script>

<template>
  <UiPill v-if="routing" :tone="ROUTING_TONE[routing] ?? 'neutral'">{{ ROUTING_LABEL[routing] ?? routing }}</UiPill>
</template>
