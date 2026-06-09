<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import type { JsonResume } from "@khayyat/shared";
import BasicsSection from "./BasicsSection.vue";
import EducationSection from "./EducationSection.vue";
import ProjectsSection from "./ProjectsSection.vue";
import SkillsSection from "./SkillsSection.vue";
import WorkSection from "./WorkSection.vue";

const props = defineProps<{
  initialLabel: string;
  initialData: JsonResume;
  initialIsDefault: boolean;
  mode: "create" | "edit";
  importReview?: boolean;
  saving?: boolean;
  error?: string | null;
}>();

const emit = defineEmits<{
  save: [payload: { label: string; data: JsonResume; isDefault: boolean }];
  cancel: [];
}>();

// Normalize once so sections can bind without null checks. Unknown sections
// (awards, certificates, …) ride along untouched thanks to passthrough.
function normalize(resume: JsonResume) {
  const clone = JSON.parse(JSON.stringify(resume)) as JsonResume;
  clone.basics = { location: {}, profiles: [], ...clone.basics };
  clone.basics.location = clone.basics.location ?? {};
  clone.work = clone.work ?? [];
  clone.education = clone.education ?? [];
  clone.skills = clone.skills ?? [];
  clone.projects = clone.projects ?? [];
  return clone as JsonResume & {
    basics: NonNullable<JsonResume["basics"]> & {
      location: NonNullable<NonNullable<JsonResume["basics"]>["location"]>;
    };
    work: NonNullable<JsonResume["work"]>;
    education: NonNullable<JsonResume["education"]>;
    skills: NonNullable<JsonResume["skills"]>;
    projects: NonNullable<JsonResume["projects"]>;
  };
}

const draft = reactive(normalize(props.initialData));
const label = ref(props.initialLabel);
const isDefault = ref(props.initialIsDefault);

const extraSections = computed(() => {
  const editable = new Set([
    "basics",
    "work",
    "education",
    "skills",
    "projects",
    "volunteer",
    "awards",
    "certificates",
    "languages",
  ]);
  const present: string[] = [];
  for (const key of ["volunteer", "awards", "certificates", "languages"]) {
    const value = (draft as Record<string, unknown>)[key];
    if (Array.isArray(value) && value.length > 0) present.push(`${key} (${value.length})`);
  }
  for (const key of Object.keys(draft)) {
    if (!editable.has(key)) present.push(key);
  }
  return present;
});

function save() {
  emit("save", {
    label: label.value.trim(),
    data: JSON.parse(JSON.stringify(draft)) as JsonResume,
    isDefault: isDefault.value,
  });
}
</script>

<template>
  <div>
    <div
      v-if="importReview"
      class="stitched mb-6 rounded-md bg-accent-50 px-4 py-3 text-sm text-accent-800"
    >
      <strong class="font-semibold">Review the imported draft.</strong>
      The local model parsed your resume — check every field before saving. Nothing is stored
      until you hit Create.
    </div>

    <div class="flex items-end justify-between gap-4">
      <div class="flex-1">
        <label class="block">
          <span class="text-xs font-medium text-stone-600">Profile label</span>
          <input
            v-model="label"
            type="text"
            placeholder='e.g. "Full-Stack Engineer"'
            class="mt-1 w-full max-w-sm rounded-md border border-stone-300 bg-white px-3 py-2 text-sm placeholder:text-stone-400 focus:border-accent-500 focus:ring-1 focus:ring-accent-500 focus:outline-none"
          />
        </label>
      </div>
      <label class="flex items-center gap-2 pb-2 text-sm text-stone-600">
        <input v-model="isDefault" type="checkbox" class="accent-accent-700" />
        Default profile
      </label>
      <div class="flex gap-2 pb-0.5">
        <button
          type="button"
          class="rounded-md border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
          @click="emit('cancel')"
        >
          Cancel
        </button>
        <button
          type="button"
          class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800 disabled:opacity-50"
          :disabled="saving || label.trim().length === 0"
          @click="save"
        >
          {{ saving ? "Saving…" : mode === "create" ? "Create profile" : "Save changes" }}
        </button>
      </div>
    </div>

    <p v-if="error" class="mt-3 rounded-md bg-red-50 px-4 py-2 text-sm text-red-700">
      {{ error }}
    </p>

    <div class="mt-6 flex flex-col gap-6">
      <BasicsSection :basics="draft.basics" />
      <WorkSection v-model="draft.work" />
      <SkillsSection v-model="draft.skills" />
      <EducationSection v-model="draft.education" />
      <ProjectsSection v-model="draft.projects" />
    </div>

    <p v-if="extraSections.length" class="mt-4 text-xs text-stone-400">
      Carried along unchanged: {{ extraSections.join(", ") }}.
    </p>
  </div>
</template>
