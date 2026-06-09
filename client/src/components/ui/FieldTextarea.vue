<script setup lang="ts">
defineProps<{
  label: string;
  placeholder?: string;
  rows?: number;
  hint?: string;
}>();

const model = defineModel<string>({ default: "" });
</script>

<template>
  <label class="block">
    <span class="text-xs font-medium text-stone-600">{{ label }}</span>
    <textarea
      v-model="model"
      :rows="rows ?? 3"
      :placeholder="placeholder"
      class="mt-1 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm placeholder:text-stone-400 focus:border-accent-500 focus:ring-1 focus:ring-accent-500 focus:outline-none"
    />
    <span v-if="hint" class="mt-1 block text-[11px] text-stone-400">{{ hint }}</span>
  </label>
</template>
