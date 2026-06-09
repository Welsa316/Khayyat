<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useApplicationsStore } from "../stores/applications";
import { useJobsStore } from "../stores/jobs";
import { useProfilesStore } from "../stores/profiles";
import { useSystemStore } from "../stores/system";

const system = useSystemStore();
const profiles = useProfilesStore();
const jobs = useJobsStore();
const applications = useApplicationsStore();

onMounted(() => {
  system.checkHealth();
  profiles.fetchAll();
  jobs.fetchAll();
  applications.fetchAll();
});

const checks = [
  { key: "server" as const, label: "API server", hint: "npm run dev" },
  { key: "db" as const, label: "PostgreSQL", hint: "docker compose up -d" },
  { key: "ollama" as const, label: "Ollama", hint: "ollama serve" },
];

const statusCards = [
  { status: "draft", label: "Drafts" },
  { status: "ready", label: "Ready" },
  { status: "applied", label: "Applied" },
  { status: "archived", label: "Archived" },
];

const loaded = computed(
  () => !profiles.loading && !jobs.loading && !applications.loading,
);

const isFirstRun = computed(
  () =>
    loaded.value &&
    profiles.profiles.length === 0 &&
    jobs.jobs.length === 0 &&
    applications.applications.length === 0,
);

const recent = computed(() => applications.applications.slice(0, 5));

const nextStep = computed(() => {
  if (profiles.profiles.length === 0)
    return { to: "/profiles", label: "Create your master profile", hint: "Import your existing resume — the local model structures it for review." };
  if (jobs.jobs.length === 0)
    return { to: "/jobs/new", label: "Add your first job", hint: "Paste a posting you care about and parse it." };
  if (applications.applications.length === 0)
    return { to: "/tailor", label: "Tailor your first application", hint: "Generate a resume, cover letter, and match report." };
  return null;
});
</script>

<template>
  <div class="mx-auto max-w-5xl px-8 py-10">
    <h1 class="font-display text-2xl font-semibold tracking-tight">Dashboard</h1>
    <p class="mt-1 text-sm text-stone-500">
      Local-first resume tailoring — everything stays on this machine.
    </p>

    <!-- First-run guidance / next step -->
    <div v-if="isFirstRun" class="stitched mt-8 rounded-lg px-8 py-12 text-center">
      <p class="font-display text-xl text-stone-700">Welcome to Khayyat</p>
      <p class="mx-auto mt-2 max-w-lg text-sm text-stone-500">
        Khayyat re-emphasizes your <em>real</em> experience for each job you apply to. It never
        invents anything, and you review and submit every application yourself. Start with your
        master profile.
      </p>
      <RouterLink
        to="/profiles"
        class="mt-6 inline-block rounded-md bg-accent-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-800"
      >
        Set up your profile
      </RouterLink>
    </div>

    <div
      v-else-if="nextStep"
      class="mt-8 flex items-center justify-between rounded-lg border border-accent-200 bg-accent-50 px-6 py-4"
    >
      <div>
        <p class="text-sm font-medium text-accent-900">Next: {{ nextStep.label }}</p>
        <p class="mt-0.5 text-xs text-accent-800/70">{{ nextStep.hint }}</p>
      </div>
      <RouterLink
        :to="nextStep.to"
        class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800"
      >
        Go
      </RouterLink>
    </div>

    <!-- Counts -->
    <section v-if="!isFirstRun" class="mt-8">
      <div class="grid grid-cols-4 gap-4">
        <RouterLink
          v-for="card in statusCards"
          :key="card.status"
          to="/applications"
          class="rounded-lg border border-stone-200 bg-white px-5 py-4 transition-all hover:border-accent-300 hover:shadow-sm"
        >
          <p class="font-display text-2xl font-semibold text-stone-900">
            {{ applications.countByStatus[card.status] ?? 0 }}
          </p>
          <p class="mt-0.5 text-xs text-stone-500">{{ card.label }}</p>
        </RouterLink>
      </div>
    </section>

    <!-- Recent applications -->
    <section v-if="recent.length" class="mt-8">
      <div class="flex items-baseline justify-between">
        <h2 class="text-sm font-medium text-stone-700">Recent applications</h2>
        <RouterLink to="/applications" class="text-xs text-accent-700 hover:underline">
          View all
        </RouterLink>
      </div>
      <div class="mt-3 overflow-hidden rounded-lg border border-stone-200 bg-white">
        <RouterLink
          v-for="app in recent"
          :key="app.id"
          to="/applications"
          class="flex items-center justify-between border-b border-stone-100 px-5 py-3 last:border-0 hover:bg-stone-50"
        >
          <div>
            <p class="text-sm font-medium text-stone-900">
              {{ app.jobDescription?.title ?? "Application" }}
            </p>
            <p class="text-xs text-stone-500">
              {{ app.jobDescription?.company || "—" }} · {{ app.profile?.label }}
            </p>
          </div>
          <div class="flex items-center gap-3">
            <span
              v-if="app.matchReport"
              class="font-display text-sm font-semibold"
              :class="
                app.matchReport.score >= 75
                  ? 'text-accent-700'
                  : app.matchReport.score >= 50
                    ? 'text-amber-600'
                    : 'text-red-600'
              "
            >
              {{ app.matchReport.score }}
            </span>
            <span class="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-600">
              {{ app.status }}
            </span>
          </div>
        </RouterLink>
      </div>
    </section>

    <!-- Quick actions -->
    <section v-if="!isFirstRun" class="mt-8 grid grid-cols-3 gap-4">
      <RouterLink
        to="/jobs/new"
        class="rounded-lg border border-stone-200 bg-white px-5 py-4 text-sm font-medium text-stone-700 transition-all hover:border-accent-300 hover:text-accent-800"
      >
        + Add a job
      </RouterLink>
      <RouterLink
        to="/tailor"
        class="rounded-lg border border-stone-200 bg-white px-5 py-4 text-sm font-medium text-stone-700 transition-all hover:border-accent-300 hover:text-accent-800"
      >
        ✂ Open the workspace
      </RouterLink>
      <RouterLink
        to="/profiles"
        class="rounded-lg border border-stone-200 bg-white px-5 py-4 text-sm font-medium text-stone-700 transition-all hover:border-accent-300 hover:text-accent-800"
      >
        ☰ Edit profiles
      </RouterLink>
    </section>

    <!-- System status -->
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
            <template v-if="!system.checked">Checking…</template>
            <template v-else-if="system[check.key]">Connected</template>
            <template v-else>Unreachable — try <code class="font-mono">{{ check.hint }}</code></template>
          </p>
        </div>
      </div>
    </section>
  </div>
</template>
