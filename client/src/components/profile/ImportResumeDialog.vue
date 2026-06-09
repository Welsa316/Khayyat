<script setup lang="ts">
import { ref } from "vue";
import { useProfilesStore } from "../../stores/profiles";

const emit = defineEmits<{
  close: [];
  imported: [];
}>();

const profiles = useProfilesStore();
const rawText = ref("");

async function runImport() {
  const ok = await profiles.importResume(rawText.value);
  if (ok) emit("imported");
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-6"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-2xl rounded-xl bg-white p-6 shadow-2xl">
      <div class="flex items-start justify-between">
        <div>
          <h2 class="font-display text-lg font-semibold">Import from resume</h2>
          <p class="mt-1 text-sm text-stone-500">
            Paste the plain text of your current resume. The local model converts it into a
            structured profile — you review everything before it is saved.
          </p>
        </div>
        <button
          type="button"
          class="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>

      <textarea
        v-model="rawText"
        :rows="12"
        :disabled="profiles.importing"
        placeholder="JANE DOE — Full-Stack Engineer&#10;Berlin · jane@example.com&#10;&#10;EXPERIENCE&#10;Acme GmbH — Senior Developer (2021–present)&#10;· Built …"
        class="stitched mt-4 w-full rounded-md bg-stone-50 px-3 py-2 font-mono text-xs leading-relaxed placeholder:text-stone-400 focus:outline-none disabled:opacity-60"
      />

      <p v-if="profiles.importError" class="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
        {{ profiles.importError }}
      </p>

      <div class="mt-4 flex items-center justify-between">
        <p class="text-xs text-stone-400">
          Runs entirely on your machine{{ profiles.importing ? " — this can take a minute" : "" }}.
        </p>
        <button
          type="button"
          class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800 disabled:opacity-50"
          :disabled="profiles.importing || rawText.trim().length < 40"
          @click="runImport"
        >
          <span v-if="profiles.importing" class="inline-flex items-center gap-2">
            <span
              class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white"
            />
            Parsing…
          </span>
          <span v-else>Parse with local model</span>
        </button>
      </div>
    </div>
  </div>
</template>
