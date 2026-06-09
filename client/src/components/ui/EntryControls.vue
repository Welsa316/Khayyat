<script setup lang="ts">
defineProps<{
  index: number;
  count: number;
}>();

defineEmits<{
  remove: [];
  move: [direction: -1 | 1];
}>();
</script>

<template>
  <div class="flex items-center gap-1">
    <button
      type="button"
      class="rounded p-1 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700 disabled:opacity-30"
      :disabled="index === 0"
      title="Move up"
      @click="$emit('move', -1)"
    >
      ↑
    </button>
    <button
      type="button"
      class="rounded p-1 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700 disabled:opacity-30"
      :disabled="index === count - 1"
      title="Move down"
      @click="$emit('move', 1)"
    >
      ↓
    </button>
    <button
      type="button"
      class="rounded p-1 text-stone-400 transition-colors hover:bg-red-50 hover:text-red-600"
      title="Remove"
      @click="$emit('remove')"
    >
      ✕
    </button>
  </div>
</template>
