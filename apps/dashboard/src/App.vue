<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api } from "./lib/api";
import { setTheme, theme, type ThemeChoice } from "./lib/theme";
import { NAV, setAuthenticated } from "./router";

const route = useRoute();
const router = useRouter();
const isPublic = computed(() => Boolean(route.meta.public));
const drawerOpen = ref(false);
const openActions = ref<number | null>(null);
let timer: ReturnType<typeof setInterval> | undefined;

async function refreshBadge() {
  if (isPublic.value || document.visibilityState !== "visible") return;
  try {
    const { items } = await api.get<{ items: unknown[] }>("/human-actions?status=open");
    openActions.value = items.length;
  } catch {
    /* badge is best-effort */
  }
}

onMounted(() => {
  void refreshBadge();
  timer = setInterval(refreshBadge, 60_000);
});
onUnmounted(() => clearInterval(timer));
watch(() => route.fullPath, () => {
  drawerOpen.value = false;
  void refreshBadge();
});

async function signOut() {
  await api.post("/auth/logout").catch(() => undefined);
  setAuthenticated(false);
  await router.push({ name: "login" });
}

const MOBILE_TABS = [
  { name: "overview", label: "Overview", path: "/" },
  { name: "actions", label: "Needs you", path: "/actions" },
  { name: "shortlist", label: "Shortlist", path: "/shortlist" },
  { name: "activity", label: "Activity", path: "/activity" },
] as const;

const themes: { value: ThemeChoice; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Auto" },
];

function isActive(name: string) {
  if (name === "activity") return route.name === "activity" || route.name === "run";
  if (name === "discovery") return route.name === "discovery" || route.name === "job";
  if (name === "pipeline") return route.name === "pipeline" || route.name === "application";
  if (name === "profile") return route.name === "profile" || route.name === "facts";
  return route.name === name;
}
</script>

<template>
  <RouterView v-if="isPublic" />

  <div v-else class="min-h-dvh lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
    <!-- Desktop navigation frame -->
    <aside class="sticky top-0 hidden h-dvh flex-col bg-frame text-frame-ink lg:flex">
      <div class="px-5 pt-6 pb-5">
        <p class="text-[15px] font-semibold tracking-[-0.01em]">Agency</p>
        <p class="mt-0.5 text-[12px] text-frame-ink-2">Recruitment operations</p>
      </div>
      <nav class="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        <div v-for="group in NAV" :key="group.group" class="mb-4">
          <p class="px-2 pb-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-frame-ink-2 uppercase">{{ group.group }}</p>
          <RouterLink
            v-for="item in group.items"
            :key="item.name"
            :to="item.path"
            class="flex items-center justify-between rounded-md px-2 py-1.5 text-[13.5px] transition-colors"
            :class="isActive(item.name) ? 'bg-frame-2 text-frame-ink' : 'text-frame-ink-2 hover:bg-frame-2 hover:text-frame-ink'"
            :aria-current="isActive(item.name) ? 'page' : undefined"
          >
            <span>{{ item.label }}</span>
            <span v-if="item.name === 'actions' && openActions" class="num rounded bg-frame-ink px-1.5 text-[11px] font-semibold text-frame">{{ openActions }}</span>
          </RouterLink>
        </div>
      </nav>
      <div class="border-t border-white/10 px-4 py-4">
        <div class="mb-3 flex rounded-md bg-frame-2 p-0.5" role="radiogroup" aria-label="Theme">
          <button
            v-for="t in themes"
            :key="t.value"
            type="button"
            role="radio"
            :aria-checked="theme === t.value"
            class="flex-1 rounded px-2 py-1 text-[12px] transition-colors"
            :class="theme === t.value ? 'bg-frame-ink text-frame' : 'text-frame-ink-2 hover:text-frame-ink'"
            @click="setTheme(t.value)"
          >{{ t.label }}</button>
        </div>
        <button type="button" class="text-[12.5px] text-frame-ink-2 hover:text-frame-ink" @click="signOut">Sign out</button>
      </div>
    </aside>

    <!-- Mobile top bar -->
    <header class="sticky top-0 z-30 flex h-12 items-center justify-between bg-frame px-4 text-frame-ink lg:hidden">
      <p class="text-[14px] font-semibold">Agency</p>
      <button type="button" class="rounded-md px-2 py-1 text-[13px] text-frame-ink-2 hover:text-frame-ink" :aria-expanded="drawerOpen" aria-controls="mobile-drawer" @click="drawerOpen = !drawerOpen">
        {{ drawerOpen ? "Close" : "Menu" }}
      </button>
    </header>

    <!-- Mobile drawer: every page, labeled -->
    <div v-if="drawerOpen" id="mobile-drawer" class="fixed inset-x-0 top-12 bottom-0 z-30 overflow-y-auto bg-frame px-4 pt-2 pb-28 text-frame-ink lg:hidden">
      <div v-for="group in NAV" :key="group.group" class="mb-4">
        <p class="pb-1 text-[10.5px] font-semibold tracking-[0.08em] text-frame-ink-2 uppercase">{{ group.group }}</p>
        <RouterLink v-for="item in group.items" :key="item.name" :to="item.path" class="block rounded-md px-2 py-2.5 text-[15px]" :class="isActive(item.name) ? 'bg-frame-2' : 'text-frame-ink-2'">{{ item.label }}</RouterLink>
      </div>
      <div class="mt-2 flex rounded-md bg-frame-2 p-0.5" role="radiogroup" aria-label="Theme">
        <button v-for="t in themes" :key="t.value" type="button" role="radio" :aria-checked="theme === t.value" class="flex-1 rounded px-2 py-2 text-[13px]" :class="theme === t.value ? 'bg-frame-ink text-frame' : 'text-frame-ink-2'" @click="setTheme(t.value)">{{ t.label }}</button>
      </div>
      <button type="button" class="mt-4 text-[14px] text-frame-ink-2" @click="signOut">Sign out</button>
    </div>

    <main class="min-w-0 px-4 pt-5 pb-28 sm:px-6 lg:px-10 lg:pt-9 lg:pb-14">
      <div class="mx-auto max-w-[1320px]">
        <RouterView />
      </div>
    </main>

    <!-- Mobile bottom navigation: labeled, since touch has no hover tooltips -->
    <nav class="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Primary">
      <RouterLink
        v-for="tab in MOBILE_TABS"
        :key="tab.name"
        :to="tab.path"
        class="relative flex h-14 flex-col items-center justify-center text-[11.5px] font-medium"
        :class="isActive(tab.name) ? 'text-ink' : 'text-ink-3'"
        :aria-current="isActive(tab.name) ? 'page' : undefined"
      >
        <span class="mb-1 h-0.5 w-6 rounded-full" :class="isActive(tab.name) ? 'bg-accent' : 'bg-transparent'" />
        {{ tab.label }}
        <span v-if="tab.name === 'actions' && openActions" class="num absolute top-1.5 right-[22%] rounded-full bg-danger px-1.5 text-[10px] leading-4 font-semibold text-white">{{ openActions }}</span>
      </RouterLink>
    </nav>
  </div>
</template>
