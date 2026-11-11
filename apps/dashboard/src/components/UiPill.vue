<script setup lang="ts">
defineProps<{ tone?: "neutral" | "ok" | "warn" | "danger" | "accent"; mono?: boolean }>();
</script>

<template>
  <span
    class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] leading-4 font-medium whitespace-nowrap"
    :class="[
      {
        neutral: 'bg-surface-2 text-ink-2',
        ok: 'bg-ok-soft text-ok',
        warn: 'bg-warn-soft text-warn',
        danger: 'bg-danger-soft text-danger',
        accent: 'bg-accent-soft text-accent',
      }[tone ?? 'neutral'],
      mono ? 'num' : '',
    ]"
  ><slot /></span>
</template>
