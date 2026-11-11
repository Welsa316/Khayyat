<script setup lang="ts">
defineProps<{ title: string; subtitle?: string }>();
</script>

<template>
  <header class="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
    <div class="min-w-0">
      <h1 class="text-[22px] font-semibold tracking-[-0.02em] text-ink sm:text-[26px]">{{ title }}</h1>
      <p v-if="subtitle" class="mt-1 max-w-[70ch] text-[13.5px] leading-relaxed text-ink-3">{{ subtitle }}</p>
    </div>
    <div class="flex flex-wrap items-center gap-2"><slot /></div>
  </header>
</template>
