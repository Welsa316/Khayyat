<script setup lang="ts">
import { RouterLink, RouterView } from "vue-router";

const navItems = [
  { to: "/", label: "Dashboard" },
  { to: "/profiles", label: "Profiles" },
  { to: "/jobs", label: "Jobs" },
  { to: "/tailor", label: "Tailor" },
  { to: "/applications", label: "Applications" },
  { to: "/settings", label: "Settings" },
];
</script>

<template>
  <div class="flex min-h-screen">
    <aside class="flex w-56 shrink-0 flex-col border-r border-stone-200 bg-white">
      <div class="flex items-center gap-2.5 px-5 pt-6 pb-8">
        <div
          class="flex h-9 w-9 items-center justify-center rounded-lg bg-accent-700 font-serif text-lg text-white"
        >
          خ
        </div>
        <div>
          <p class="font-display text-sm font-semibold tracking-tight text-stone-900">Khayyat</p>
          <p class="text-xs text-stone-500">Resume tailor</p>
        </div>
      </div>
      <nav class="flex flex-col gap-1 px-3">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="rounded-md px-3 py-2 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900"
          exact-active-class="bg-accent-50 text-accent-800 hover:bg-accent-50 hover:text-accent-800"
        >
          {{ item.label }}
        </RouterLink>
      </nav>
      <div class="mt-auto px-5 py-4">
        <p class="text-xs leading-relaxed text-stone-400">
          All data stays on this machine. No cloud calls.
        </p>
      </div>
    </aside>
    <main class="min-w-0 flex-1">
      <RouterView />
    </main>
  </div>
</template>
