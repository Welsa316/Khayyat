<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api } from "../lib/api";
import { useSettingsStore } from "../stores/settings";

const settings = useSettingsStore();

const baseUrlDraft = ref("");
const testResult = ref<"idle" | "testing" | "ok" | "fail">("idle");

// Model registry from the product spec — shown as guidance under the picker.
const registry = [
  { tag: "qwen2.5:14b", role: "Default", note: "Best quality for the hardware, ~9 GB VRAM" },
  { tag: "llama3.1:8b", role: "Light", note: "Floor for 8 GB machines, ~6 GB VRAM" },
  { tag: "gemma2:9b", role: "Prose", note: "Most natural cover-letter voice, ~7 GB VRAM" },
  { tag: "qwen2.5:32b", role: "High", note: "24 GB GPUs, near-cloud quality, ~20 GB VRAM" },
];

onMounted(async () => {
  await settings.load();
  baseUrlDraft.value = settings.ollamaBaseUrl;
});

async function testConnection() {
  testResult.value = "testing";
  try {
    const res = await api.get<{ healthy: boolean }>("/health/ollama");
    testResult.value = res.healthy ? "ok" : "fail";
  } catch {
    testResult.value = "fail";
  }
}

async function saveBaseUrl() {
  await settings.save({ ollamaBaseUrl: baseUrlDraft.value });
  testResult.value = "idle";
  await settings.loadModels();
}

async function pickModel(model: string) {
  await settings.save({ defaultModel: model });
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-8 py-10">
    <h1 class="text-2xl font-semibold tracking-tight">Settings</h1>
    <p class="mt-1 text-sm text-stone-500">
      Khayyat talks only to your local Ollama. All resume and profile data stays on this
      machine — no telemetry, no cloud calls.
    </p>

    <section class="mt-8 rounded-lg border border-stone-200 bg-white p-6">
      <h2 class="text-sm font-semibold text-stone-800">Ollama connection</h2>
      <label class="mt-4 block text-xs font-medium text-stone-600" for="base-url">
        Base URL
      </label>
      <div class="mt-1 flex gap-2">
        <input
          id="base-url"
          v-model="baseUrlDraft"
          type="url"
          class="w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:border-accent-500 focus:ring-1 focus:ring-accent-500 focus:outline-none"
          placeholder="http://localhost:11434"
        />
        <button
          class="shrink-0 rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800 disabled:opacity-50"
          :disabled="settings.saving || baseUrlDraft === settings.ollamaBaseUrl"
          @click="saveBaseUrl"
        >
          Save
        </button>
        <button
          class="shrink-0 rounded-md border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-50"
          :disabled="testResult === 'testing'"
          @click="testConnection"
        >
          {{ testResult === "testing" ? "Testing…" : "Test connection" }}
        </button>
      </div>
      <p v-if="testResult === 'ok'" class="mt-2 text-xs font-medium text-accent-700">
        ✓ Connected — Ollama is reachable.
      </p>
      <p v-else-if="testResult === 'fail'" class="mt-2 text-xs font-medium text-red-600">
        ✗ Not reachable. Start Ollama with <code class="font-mono">ollama serve</code> and
        check the URL.
      </p>
      <p v-if="settings.saveError" class="mt-2 text-xs font-medium text-red-600">
        {{ settings.saveError }}
      </p>
    </section>

    <section class="mt-6 rounded-lg border border-stone-200 bg-white p-6">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-semibold text-stone-800">Model</h2>
        <span v-if="settings.saved" class="text-xs font-medium text-accent-700">Saved ✓</span>
      </div>

      <p v-if="settings.modelsError" class="mt-3 text-sm text-red-600">
        {{ settings.modelsError }}
      </p>
      <p v-else-if="settings.models.length === 0 && !settings.loading" class="mt-3 text-sm text-stone-500">
        No models installed yet. Pull one with e.g.
        <code class="rounded bg-stone-100 px-1 py-0.5 font-mono text-xs">ollama pull qwen2.5:14b</code>
      </p>

      <div v-else class="mt-3 flex flex-col gap-2">
        <label
          v-for="model in settings.models"
          :key="model"
          class="flex cursor-pointer items-center gap-3 rounded-md border px-4 py-3 transition-colors"
          :class="
            model === settings.defaultModel
              ? 'border-accent-500 bg-accent-50'
              : 'border-stone-200 hover:bg-stone-50'
          "
        >
          <input
            type="radio"
            name="model"
            class="accent-accent-700"
            :checked="model === settings.defaultModel"
            @change="pickModel(model)"
          />
          <span class="font-mono text-sm">{{ model }}</span>
          <span
            v-if="model === settings.defaultModel"
            class="ml-auto text-xs font-medium text-accent-700"
            >active</span
          >
        </label>
      </div>

      <h3 class="mt-6 text-xs font-semibold tracking-wide text-stone-500 uppercase">
        Recommended models
      </h3>
      <ul class="mt-2 divide-y divide-stone-100">
        <li v-for="entry in registry" :key="entry.tag" class="flex items-baseline gap-3 py-2">
          <code class="w-32 shrink-0 font-mono text-xs text-stone-700">{{ entry.tag }}</code>
          <span class="w-14 shrink-0 text-xs font-medium text-stone-500">{{ entry.role }}</span>
          <span class="text-xs text-stone-500">{{ entry.note }}</span>
          <span
            v-if="settings.models.includes(entry.tag)"
            class="ml-auto shrink-0 rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-medium text-accent-800"
          >
            installed
          </span>
        </li>
      </ul>
    </section>
  </div>
</template>
