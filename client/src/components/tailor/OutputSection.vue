<script setup lang="ts">
import type { PartStatus } from "../../stores/tailor";

defineProps<{
  title: string;
  status: PartStatus;
  error: string | null;
  buffer: string;
  /** Hide the raw token ticker (cover letter streams into its own textarea). */
  hideStream?: boolean;
  canRegenerate: boolean;
}>();

defineEmits<{ regenerate: [] }>();

const statusLabels: Record<PartStatus, string> = {
  idle: "",
  pending: "queued",
  generating: "generating…",
  retrying: "invalid JSON — retrying…",
  done: "done",
  error: "failed",
};
</script>

<template>
  <section class="rounded-lg border border-stone-200 bg-white">
    <header class="flex items-center justify-between border-b border-stone-100 px-5 py-3">
      <div class="flex items-center gap-2.5">
        <h2 class="font-display text-sm font-semibold text-stone-900">{{ title }}</h2>
        <span
          v-if="status !== 'idle'"
          class="rounded-full px-2 py-0.5 text-[10px] font-medium"
          :class="{
            'bg-stone-100 text-stone-500': status === 'pending',
            'bg-amber-100 text-amber-700': status === 'generating' || status === 'retrying',
            'bg-accent-100 text-accent-800': status === 'done',
            'bg-red-100 text-red-700': status === 'error',
          }"
        >
          {{ statusLabels[status] }}
        </span>
      </div>
      <button
        v-if="canRegenerate"
        type="button"
        class="rounded-md border border-stone-200 px-2.5 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 disabled:opacity-40"
        :disabled="status === 'generating' || status === 'pending' || status === 'retrying'"
        @click="$emit('regenerate')"
      >
        ↻ Regenerate
      </button>
    </header>

    <div class="px-5 py-4">
      <div
        v-if="(status === 'generating' || status === 'retrying') && !hideStream"
        class="max-h-36 overflow-hidden rounded-md bg-stone-900 px-4 py-3"
      >
        <pre
          class="font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-stone-400"
          >{{ buffer.slice(-1500) || "…" }}<span class="animate-pulse text-accent-300">▌</span></pre
        >
      </div>

      <p v-else-if="status === 'error'" class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
        {{ error }}
      </p>

      <slot v-else />
    </div>
  </section>
</template>
