<script setup lang="ts">
defineProps<{ tier: string | null }>();
</script>

<template>
  <span
    v-if="tier"
    class="num inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[12px] font-semibold"
    :class="{
      'bg-ink text-bg': tier === 'S',
      'bg-accent-soft text-accent ring-1 ring-accent/40': tier === 'A',
      'bg-surface-2 text-ink-2 ring-1 ring-line-strong': tier === 'B',
      'text-ink-3 ring-1 ring-line': tier === 'C',
    }"
    :title="`Tier ${tier}`"
    :aria-label="`Tier ${tier}`"
  >{{ tier }}</span>
  <span v-else class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-3 ring-1 ring-line" aria-label="No tier">–</span>
</template>
