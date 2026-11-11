<script setup lang="ts">
defineProps<{ title: string; body?: string }>();
</script>

<template>
  <div class="rounded-[10px] border border-dashed border-line-strong px-6 py-10 text-center">
    <p class="text-[14px] font-semibold text-ink">{{ title }}</p>
    <p v-if="body" class="mx-auto mt-1.5 max-w-[56ch] text-[13px] leading-relaxed text-ink-3">{{ body }}</p>
    <div v-if="$slots.default" class="mt-4 flex justify-center gap-2"><slot /></div>
  </div>
</template>
