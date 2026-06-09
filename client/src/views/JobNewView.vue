<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import FieldInput from "../components/ui/FieldInput.vue";
import { ApiError } from "../lib/api";
import { useJobsStore } from "../stores/jobs";

const router = useRouter();
const jobs = useJobsStore();

const title = ref("");
const company = ref("");
const sourceUrl = ref("");
const rawText = ref("");
const saving = ref(false);
const error = ref<string | null>(null);

async function save() {
  saving.value = true;
  error.value = null;
  try {
    const job = await jobs.create({
      title: title.value.trim(),
      company: company.value.trim() || undefined,
      sourceUrl: sourceUrl.value.trim() || undefined,
      rawText: rawText.value,
    });
    // Parse immediately — the detail view shows progress and the result.
    router.push({ path: `/jobs/${job.id}`, query: { parse: "1" } });
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : "Could not save the job";
    saving.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-8 py-10">
    <RouterLink to="/jobs" class="text-xs text-stone-400 hover:text-stone-600">← All jobs</RouterLink>
    <h1 class="font-display mt-2 text-2xl font-semibold tracking-tight">Add a job</h1>
    <p class="mt-1 text-sm text-stone-500">
      Paste the full posting text — the structured parse runs on your machine right after saving.
    </p>

    <div class="mt-6 rounded-lg border border-stone-200 bg-white p-6">
      <div class="grid grid-cols-2 gap-4">
        <FieldInput v-model="title" label="Job title *" placeholder="Senior Frontend Engineer" />
        <FieldInput v-model="company" label="Company" placeholder="Globex (optional)" />
      </div>
      <div class="mt-4">
        <FieldInput
          v-model="sourceUrl"
          label="Source URL"
          placeholder="https://… (optional)"
        />
      </div>
      <label class="mt-4 block">
        <span class="text-xs font-medium text-stone-600">Posting text *</span>
        <textarea
          v-model="rawText"
          :rows="14"
          placeholder="Paste the entire job description here…"
          class="stitched mt-1 w-full rounded-md bg-stone-50 px-3 py-2 text-sm leading-relaxed placeholder:text-stone-400 focus:outline-none"
        />
      </label>

      <p v-if="error" class="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
        {{ error }}
      </p>

      <div class="mt-4 flex justify-end gap-2">
        <RouterLink
          to="/jobs"
          class="rounded-md border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
        >
          Cancel
        </RouterLink>
        <button
          type="button"
          class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800 disabled:opacity-50"
          :disabled="saving || title.trim().length === 0 || rawText.trim().length < 40"
          @click="save"
        >
          {{ saving ? "Saving…" : "Save & parse" }}
        </button>
      </div>
    </div>
  </div>
</template>
