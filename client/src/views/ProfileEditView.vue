<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { JsonResume, ProfileDto } from "@khayyat/shared";
import ProfileEditor from "../components/profile/ProfileEditor.vue";
import { ApiError } from "../lib/api";
import { useProfilesStore } from "../stores/profiles";

const route = useRoute();
const router = useRouter();
const profiles = useProfilesStore();

const profileId = typeof route.params.id === "string" ? route.params.id : null;
const fromImport = route.query.from === "import";

const loaded = ref(false);
const notFound = ref(false);
const existing = ref<ProfileDto | null>(null);
const initialData = ref<JsonResume>({});
const saving = ref(false);
const saveError = ref<string | null>(null);

onMounted(async () => {
  if (profileId) {
    existing.value = await profiles.fetchOne(profileId);
    if (!existing.value) {
      notFound.value = true;
    } else {
      initialData.value = existing.value.data;
    }
  } else if (fromImport && profiles.importDraft) {
    initialData.value = profiles.importDraft;
  }
  loaded.value = true;
});

async function onSave(payload: { label: string; data: JsonResume; isDefault: boolean }) {
  saving.value = true;
  saveError.value = null;
  try {
    if (existing.value) {
      await profiles.update(existing.value.id, payload);
    } else {
      await profiles.create(payload);
      profiles.clearImportDraft();
    }
    router.push("/profiles");
  } catch (err) {
    saveError.value = err instanceof ApiError ? err.message : "Could not save the profile";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-8 py-10">
    <RouterLink to="/profiles" class="text-xs text-stone-400 hover:text-stone-600">
      ← All profiles
    </RouterLink>
    <h1 class="font-display mt-2 text-2xl font-semibold tracking-tight">
      {{ existing ? "Edit profile" : fromImport ? "Review imported profile" : "New profile" }}
    </h1>

    <p v-if="notFound" class="mt-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      Profile not found.
    </p>

    <div v-else-if="loaded" class="mt-6">
      <ProfileEditor
        :initial-label="existing?.label ?? ''"
        :initial-data="initialData"
        :initial-is-default="existing?.isDefault ?? false"
        :mode="existing ? 'edit' : 'create'"
        :import-review="fromImport && !existing"
        :saving="saving"
        :error="saveError"
        @save="onSave"
        @cancel="router.push('/profiles')"
      />
    </div>
  </div>
</template>
