<script setup lang="ts">
import { computed } from "vue";
import { renderMarkdown } from "../lib/markdown";

const props = defineProps<{ source: string }>();
// renderMarkdown escapes all HTML before adding its own tags.
const html = computed(() => renderMarkdown(props.source));
</script>

<template>
  <div class="prose-report text-[13.5px]" v-html="html" />
</template>
