<script setup lang="ts">
import { onMounted } from "vue";
import { useRouter } from "vue-router";
import type { ApplicationDto, ApplicationStatus } from "@khayyat/shared";
import { useApplicationsStore } from "../stores/applications";
import { useTailorStore } from "../stores/tailor";

const router = useRouter();
const applications = useApplicationsStore();
const tailor = useTailorStore();

const statuses: Array<ApplicationStatus | "all"> = ["all", "draft", "ready", "applied", "archived"];
const statusOptions: ApplicationStatus[] = ["draft", "ready", "applied", "archived"];

onMounted(() => {
  applications.fetchAll();
});

function openInWorkspace(app: ApplicationDto) {
  tailor.loadApplication(app);
  router.push("/tailor");
}

async function onStatusChange(app: ApplicationDto, event: Event) {
  const status = (event.target as HTMLSelectElement).value as ApplicationStatus;
  await applications.setStatus(app.id, status);
}

function scoreClass(score: number | undefined): string {
  if (score === undefined) return "text-stone-300";
  if (score >= 75) return "text-accent-700";
  if (score >= 50) return "text-amber-600";
  return "text-red-600";
}
</script>

<template>
  <div class="mx-auto max-w-6xl px-8 py-10">
    <div class="flex items-end justify-between">
      <div>
        <h1 class="font-display text-2xl font-semibold tracking-tight">Applications</h1>
        <p class="mt-1 text-sm text-stone-500">
          Everything you have tailored — you review and submit each one yourself.
        </p>
      </div>
    </div>

    <div class="mt-6 flex gap-1.5">
      <button
        v-for="status in statuses"
        :key="status"
        type="button"
        class="rounded-full px-3 py-1 text-xs font-medium transition-colors"
        :class="
          applications.statusFilter === status
            ? 'bg-accent-700 text-white'
            : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-50'
        "
        @click="applications.statusFilter = status"
      >
        {{ status }}
        <span v-if="status !== 'all' && applications.countByStatus[status]" class="opacity-70">
          · {{ applications.countByStatus[status] }}
        </span>
      </button>
    </div>

    <p v-if="applications.error" class="mt-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ applications.error }}
    </p>

    <div
      v-else-if="!applications.loading && applications.filtered.length === 0"
      class="stitched mt-10 rounded-lg px-8 py-16 text-center"
    >
      <p class="font-display text-lg text-stone-600">
        {{ applications.statusFilter === "all" ? "Nothing tailored yet" : "Nothing here" }}
      </p>
      <p class="mx-auto mt-2 max-w-md text-sm text-stone-400">
        Generate your first tailored application in the workspace and it will show up here with
        its match score and status.
      </p>
      <RouterLink
        to="/tailor"
        class="mt-6 inline-block rounded-md bg-accent-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-800"
      >
        Open the workspace
      </RouterLink>
    </div>

    <div v-else class="mt-6 overflow-hidden rounded-lg border border-stone-200 bg-white">
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-stone-200 text-left text-xs text-stone-500">
            <th class="px-5 py-3 font-medium">Job</th>
            <th class="px-3 py-3 font-medium">Profile</th>
            <th class="px-3 py-3 text-center font-medium">Match</th>
            <th class="px-3 py-3 font-medium">Model</th>
            <th class="px-3 py-3 font-medium">Updated</th>
            <th class="px-3 py-3 font-medium">Status</th>
            <th class="px-3 py-3" />
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="app in applications.filtered"
            :key="app.id"
            class="border-b border-stone-100 last:border-0 hover:bg-stone-50"
          >
            <td class="px-5 py-3">
              <p class="font-medium text-stone-900">{{ app.jobDescription?.title ?? "—" }}</p>
              <p class="text-xs text-stone-500">{{ app.jobDescription?.company || "" }}</p>
            </td>
            <td class="px-3 py-3 text-stone-600">{{ app.profile?.label ?? "—" }}</td>
            <td class="px-3 py-3 text-center">
              <span class="font-display font-semibold" :class="scoreClass(app.matchReport?.score)">
                {{ app.matchReport?.score ?? "—" }}
              </span>
            </td>
            <td class="px-3 py-3 font-mono text-xs text-stone-500">{{ app.modelUsed ?? "—" }}</td>
            <td class="px-3 py-3 text-xs text-stone-500">
              {{ new Date(app.updatedAt).toLocaleDateString() }}
            </td>
            <td class="px-3 py-3">
              <select
                :value="app.status"
                class="rounded-md border border-stone-200 bg-white px-2 py-1 text-xs focus:border-accent-500 focus:outline-none"
                @change="onStatusChange(app, $event)"
              >
                <option v-for="s in statusOptions" :key="s" :value="s">{{ s }}</option>
              </select>
            </td>
            <td class="px-3 py-3 text-right">
              <button
                type="button"
                class="rounded-md border border-stone-200 px-3 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-white"
                @click="openInWorkspace(app)"
              >
                Open
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
