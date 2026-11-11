<script setup lang="ts">
defineProps<{ message: string | null }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <div v-if="message" role="alert" class="mb-4 flex items-start justify-between gap-3 rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] text-danger">
    <span>{{ message }}</span>
    <button v-if="$attrs.onRetry" class="btn btn-quiet h-7 text-danger" type="button" @click="$emit('retry')">Retry</button>
  </div>
</template>
