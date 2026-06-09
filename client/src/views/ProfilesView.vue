<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import type { ProfileDto } from "@khayyat/shared";
import ImportResumeDialog from "../components/profile/ImportResumeDialog.vue";
import { useProfilesStore } from "../stores/profiles";

const router = useRouter();
const profiles = useProfilesStore();
const showImport = ref(false);

onMounted(() => {
  profiles.fetchAll();
});

function roleCount(profile: ProfileDto): number {
  return profile.data.work?.length ?? 0;
}

function skillCount(profile: ProfileDto): number {
  return profile.data.skills?.flatMap((s) => s.keywords ?? []).length ?? 0;
}

function onImported() {
  showImport.value = false;
  router.push({ path: "/profiles/new", query: { from: "import" } });
}
</script>

<template>
  <div class="mx-auto max-w-5xl px-8 py-10">
    <div class="flex items-end justify-between">
      <div>
        <h1 class="font-display text-2xl font-semibold tracking-tight">Profiles</h1>
        <p class="mt-1 text-sm text-stone-500">
          Master profiles are the single source of truth tailoring draws from.
        </p>
      </div>
      <div class="flex gap-2">
        <button
          type="button"
          class="rounded-md border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
          @click="showImport = true"
        >
          Import from resume
        </button>
        <RouterLink
          to="/profiles/new"
          class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800"
        >
          New profile
        </RouterLink>
      </div>
    </div>

    <p v-if="profiles.error" class="mt-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ profiles.error }}
    </p>

    <div
      v-else-if="!profiles.loading && profiles.profiles.length === 0"
      class="stitched mt-10 rounded-lg px-8 py-16 text-center"
    >
      <p class="font-display text-lg text-stone-600">No profiles yet</p>
      <p class="mx-auto mt-2 max-w-md text-sm text-stone-400">
        Start by importing your existing resume — the local model structures it and you review
        the result. Or build one field by field.
      </p>
      <button
        type="button"
        class="mt-6 rounded-md bg-accent-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-800"
        @click="showImport = true"
      >
        Import from resume
      </button>
    </div>

    <div v-else class="mt-8 grid grid-cols-2 gap-4">
      <RouterLink
        v-for="profile in profiles.profiles"
        :key="profile.id"
        :to="`/profiles/${profile.id}`"
        class="group rounded-lg border border-stone-200 bg-white p-5 transition-all hover:border-accent-300 hover:shadow-sm"
      >
        <div class="flex items-start justify-between">
          <div>
            <h2 class="font-medium text-stone-900 group-hover:text-accent-800">
              {{ profile.label }}
            </h2>
            <p class="mt-0.5 text-sm text-stone-500">
              {{ profile.data.basics?.name || "Unnamed" }}
              <span v-if="profile.data.basics?.label"> · {{ profile.data.basics.label }}</span>
            </p>
          </div>
          <span
            v-if="profile.isDefault"
            class="rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-medium text-accent-800"
          >
            default
          </span>
        </div>
        <p class="mt-4 text-xs text-stone-400">
          {{ roleCount(profile) }} roles · {{ skillCount(profile) }} skills · updated
          {{ new Date(profile.updatedAt).toLocaleDateString() }}
        </p>
      </RouterLink>
    </div>

    <ImportResumeDialog
      v-if="showImport"
      @close="showImport = false"
      @imported="onImported"
    />
  </div>
</template>
