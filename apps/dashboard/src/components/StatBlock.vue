<script setup lang="ts">
defineProps<{ label: string; value: string | number; hint?: string; to?: string; tone?: "neutral" | "warn" | "danger" | "ok" }>();
</script>

<template>
  <component
    :is="to ? 'RouterLink' : 'div'"
    :to="to"
    class="card block px-4 py-3.5 transition-colors"
    :class="to ? 'hover:border-line-strong' : ''"
  >
    <p class="label">{{ label }}</p>
    <p
      class="num mt-1.5 text-[26px] font-light leading-none tracking-[-0.03em]"
      :class="{ 'text-ink': !tone || tone === 'neutral', 'text-warn': tone === 'warn', 'text-danger': tone === 'danger', 'text-ok': tone === 'ok' }"
    >{{ value }}</p>
    <p v-if="hint" class="mt-1.5 truncate text-[12px] text-ink-3">{{ hint }}</p>
  </component>
</template>
