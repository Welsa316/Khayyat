<script setup lang="ts">
import { onMounted } from "vue";
import { useSystemStore } from "../stores/system";

const system = useSystemStore();

onMounted(() => {
  system.checkHealth();
});

const checks = [
  { key: "server" as const, label: "API server" },
  { key: "db" as const, label: "PostgreSQL" },
  { key: "ollama" as const, label: "Ollama" },
];
</script>

<template>
  <div class="mx-auto max-w-5xl px-8 py-10">
    <h1 class="text-2xl font-semibold tracking-tight">Dashboard</h1>
    <p class="mt-1 text-sm text-stone-500">Local-first resume tailoring.</p>

    <section class="mt-8">
      <h2 class="text-sm font-medium text-stone-700">System status</h2>
      <div class="mt-3 grid grid-cols-3 gap-4">
        <div
          v-for="check in checks"
          :key="check.key"
          class="rounded-lg border border-stone-200 bg-white px-4 py-3"
        >
          <div class="flex items-center justify-between">
            <span class="text-sm text-stone-600">{{ check.label }}</span>
            <span
              v-if="!system.checked"
              class="h-2.5 w-2.5 animate-pulse rounded-full bg-stone-300"
            />
            <span
              v-else
              class="h-2.5 w-2.5 rounded-full"
              :class="system[check.key] ? 'bg-accent-500' : 'bg-red-400'"
            />
          </div>
          <p class="mt-1 text-xs text-stone-400">
            {{ !system.checked ? "Checking…" : system[check.key] ? "Connected" : "Unreachable" }}
          </p>
        </div>
      </div>
    </section>
  </div>
</template>
