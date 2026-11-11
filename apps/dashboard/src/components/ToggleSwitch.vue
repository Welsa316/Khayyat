<script setup lang="ts">
defineProps<{ modelValue: boolean; label: string; disabled?: boolean }>();
defineEmits<{ "update:modelValue": [value: boolean] }>();
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label"
    :disabled="disabled"
    class="relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50"
    :class="modelValue ? 'bg-ok' : 'bg-surface-3'"
    @click="$emit('update:modelValue', !modelValue)"
  ><span class="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-surface transition-transform" :class="modelValue ? 'translate-x-4' : ''" /></button>
</template>
