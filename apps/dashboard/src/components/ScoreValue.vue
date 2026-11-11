<script setup lang="ts">
// A qualification score out of 100. Muted when absent, never a fake zero.
withDefaults(defineProps<{ score: number | null; size?: "sm" | "lg" }>(), { size: "sm" });
</script>

<template>
  <span v-if="score != null" class="num text-ink" :class="size === 'lg' ? 'text-[34px] leading-none font-light tracking-[-0.03em]' : 'text-[13px]'" :aria-label="`Score ${score} of 100`">
    {{ score }}<span class="text-ink-3" :class="size === 'lg' ? 'text-[15px]' : 'text-[11px]'">/100</span>
  </span>
  <span v-else class="text-[12px] text-ink-3">Not scored</span>
</template>
