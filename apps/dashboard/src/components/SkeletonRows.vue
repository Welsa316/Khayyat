<script setup lang="ts">
withDefaults(defineProps<{ rows?: number }>(), { rows: 4 });
</script>

<template>
  <div class="space-y-2" aria-busy="true" aria-label="Loading">
    <div v-for="i in rows" :key="i" class="h-11 animate-pulse rounded-lg bg-surface-2" :style="{ opacity: 1 - i * 0.12 }" />
  </div>
</template>
