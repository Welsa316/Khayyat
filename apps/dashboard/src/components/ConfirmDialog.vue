<script setup lang="ts">
import { nextTick, ref, useId, watch } from "vue";

const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    confirmLabel: string;
    cancelLabel?: string;
    tone?: "primary" | "danger";
    pending?: boolean;
    /** Keeps the confirm button disabled until the caller's condition holds (a typed name, a ticked box). */
    confirmDisabled?: boolean;
    error?: string | null;
  }>(),
  { cancelLabel: "Cancel", tone: "primary", pending: false, confirmDisabled: false, error: null },
);
const emit = defineEmits<{ confirm: []; cancel: [] }>();
const el = ref<HTMLDialogElement | null>(null);
const titleId = useId();
let opener: HTMLElement | null = null;

// showModal() makes everything behind the dialog inert, so focus cannot leave it,
// and turns Escape into a "cancel" event.
watch(
  () => props.open,
  async (open) => {
    await nextTick();
    const d = el.value;
    if (!d) return;
    if (open && !d.open) {
      opener = document.activeElement as HTMLElement | null;
      d.showModal();
      // Start on the first field, or on Cancel: never on the consequential button.
      const first = d.querySelector<HTMLElement>("[data-autofocus], input, textarea, select") ?? d.querySelector<HTMLElement>("[data-cancel]");
      first?.focus();
    } else if (!open && d.open) {
      d.close();
      opener?.focus();
    }
  },
  { immediate: true },
);

function onCancel(e: Event) {
  e.preventDefault();
  if (!props.pending) emit("cancel");
}
</script>

<template>
  <dialog ref="el" class="dialog" :aria-labelledby="titleId" @cancel="onCancel">
    <form class="p-5" @submit.prevent="!confirmDisabled && !pending && emit('confirm')">
      <h2 :id="titleId" class="text-[16px] font-semibold tracking-[-0.01em]">{{ title }}</h2>
      <div class="mt-2 space-y-3 text-[13.5px] leading-relaxed text-ink-2"><slot /></div>
      <p v-if="error" role="alert" class="mt-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] leading-relaxed text-danger">{{ error }}</p>
      <div class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button data-cancel class="btn justify-center" type="button" :disabled="pending" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button class="btn justify-center" :class="tone === 'danger' ? 'btn-danger' : 'btn-primary'" type="submit" :disabled="pending || confirmDisabled">{{ pending ? "Working" : confirmLabel }}</button>
      </div>
    </form>
  </dialog>
</template>
