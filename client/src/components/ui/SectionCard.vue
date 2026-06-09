<script setup lang="ts">
defineProps<{
  title: string;
  subtitle?: string;
}>();
</script>

<template>
  <section class="rounded-lg border border-stone-200 bg-white">
    <header class="flex items-baseline justify-between border-b border-stone-100 px-6 py-4">
      <div>
        <h2 class="font-display text-base font-semibold text-stone-900">{{ title }}</h2>
        <p v-if="subtitle" class="mt-0.5 text-xs text-stone-500">{{ subtitle }}</p>
      </div>
      <slot name="actions" />
    </header>
    <div class="px-6 py-5">
      <slot />
    </div>
  </section>
</template>
