<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import type { JobDto, TailorPart } from "@khayyat/shared";
import AnswersCard from "../components/tailor/AnswersCard.vue";
import MatchReportCard from "../components/tailor/MatchReportCard.vue";
import OutputSection from "../components/tailor/OutputSection.vue";
import TailoredResumeCard from "../components/tailor/TailoredResumeCard.vue";
import { useJobsStore } from "../stores/jobs";
import { useProfilesStore } from "../stores/profiles";
import { useTailorStore } from "../stores/tailor";

const route = useRoute();
const profiles = useProfilesStore();
const jobs = useJobsStore();
const tailor = useTailorStore();

const showQuestions = ref(false);
const selectedJob = ref<JobDto | null>(null);

const partOptions: Array<{ key: TailorPart; label: string }> = [
  { key: "resume", label: "Resume" },
  { key: "coverLetter", label: "Cover letter" },
  { key: "answers", label: "Answers" },
  { key: "match", label: "Match report" },
];

onMounted(async () => {
  await Promise.all([profiles.fetchAll(), jobs.fetchAll()]);
  if (typeof route.query.jobId === "string") {
    // Arriving from a job page resets the workspace onto that job.
    if (tailor.jobId !== route.query.jobId) tailor.reset();
    tailor.jobId = route.query.jobId;
  }
  if (!tailor.profileId && profiles.defaultProfile) {
    tailor.profileId = profiles.defaultProfile.id;
  }
  if (!tailor.jobId && jobs.jobs.length > 0) {
    tailor.jobId = jobs.jobs[0]?.id ?? "";
  }
});

watch(
  () => tailor.jobId,
  async (jobId) => {
    selectedJob.value = jobId ? await jobs.fetchOne(jobId) : null;
  },
  { immediate: true },
);

const canGenerate = computed(
  () =>
    tailor.profileId.length > 0 &&
    tailor.jobId.length > 0 &&
    !tailor.generating &&
    tailor.selectedParts.length > 0,
);

const showEmptyState = computed(
  () => !tailor.generating && !tailor.hasAnyOutput && !tailor.globalError,
);

function togglePart(part: TailorPart) {
  tailor.selectedParts = tailor.selectedParts.includes(part)
    ? tailor.selectedParts.filter((p) => p !== part)
    : [...tailor.selectedParts, part];
}
</script>

<template>
  <div class="mx-auto max-w-7xl px-8 py-10">
    <div class="flex items-end justify-between">
      <div>
        <h1 class="font-display text-2xl font-semibold tracking-tight">Tailoring Workspace</h1>
        <p class="mt-1 text-sm text-stone-500">
          Re-emphasizes what you have actually done — never invents what you haven't.
        </p>
      </div>
      <p v-if="tailor.model" class="text-xs text-stone-400">
        model: <span class="font-mono">{{ tailor.model }}</span>
      </p>
    </div>

    <!-- Controls -->
    <div class="mt-6 rounded-lg border border-stone-200 bg-white p-4">
      <div class="flex flex-wrap items-end gap-4">
        <label class="block min-w-48 flex-1">
          <span class="text-xs font-medium text-stone-600">Profile</span>
          <select
            v-model="tailor.profileId"
            class="mt-1 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm focus:border-accent-500 focus:outline-none"
          >
            <option value="" disabled>Select a profile…</option>
            <option v-for="p in profiles.profiles" :key="p.id" :value="p.id">
              {{ p.label }}{{ p.isDefault ? " (default)" : "" }}
            </option>
          </select>
        </label>

        <label class="block min-w-48 flex-1">
          <span class="text-xs font-medium text-stone-600">Job</span>
          <select
            v-model="tailor.jobId"
            class="mt-1 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm focus:border-accent-500 focus:outline-none"
          >
            <option value="" disabled>Select a job…</option>
            <option v-for="j in jobs.jobs" :key="j.id" :value="j.id">
              {{ j.title }}{{ j.company ? ` — ${j.company}` : "" }}
            </option>
          </select>
        </label>

        <div class="flex items-center gap-3 pb-1">
          <label
            v-for="opt in partOptions"
            :key="opt.key"
            class="flex items-center gap-1.5 text-sm text-stone-600"
          >
            <input
              type="checkbox"
              class="accent-accent-700"
              :checked="tailor.selectedParts.includes(opt.key)"
              @change="togglePart(opt.key)"
            />
            {{ opt.label }}
          </label>
        </div>

        <div class="flex gap-2">
          <button
            v-if="tailor.generating"
            type="button"
            class="rounded-md border border-red-200 px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
            @click="tailor.stop()"
          >
            Stop
          </button>
          <button
            type="button"
            class="rounded-md bg-accent-700 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800 disabled:opacity-50"
            :disabled="!canGenerate"
            @click="tailor.generate()"
          >
            {{ tailor.generating ? "Generating…" : tailor.hasAnyOutput ? "Generate again" : "Generate" }}
          </button>
        </div>
      </div>

      <div class="mt-3 border-t border-stone-100 pt-3">
        <button
          type="button"
          class="text-xs font-medium text-stone-400 hover:text-stone-600"
          @click="showQuestions = !showQuestions"
        >
          {{ showQuestions ? "▾" : "▸" }} Screening questions
          {{ tailor.questions.length ? `(${tailor.questions.length})` : "" }}
        </button>
        <textarea
          v-if="showQuestions"
          v-model="tailor.questionsText"
          :rows="3"
          placeholder="One question per line, e.g.&#10;Why do you want to work at Nimbus Health?&#10;Describe your experience with PostgreSQL."
          class="mt-2 w-full rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm placeholder:text-stone-400 focus:border-accent-500 focus:bg-white focus:outline-none"
        />
        <p v-if="showQuestions && tailor.questions.length === 0" class="mt-1 text-[11px] text-stone-400">
          Without questions the Answers part is skipped.
        </p>
      </div>
    </div>

    <p v-if="tailor.globalError" class="mt-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ tailor.globalError }}
    </p>

    <div class="mt-6 grid grid-cols-[minmax(260px,1fr)_2fr] gap-6">
      <!-- Job context -->
      <aside class="flex flex-col gap-4 self-start">
        <div v-if="selectedJob" class="rounded-lg border border-stone-200 bg-white p-5">
          <h2 class="font-display text-sm font-semibold">{{ selectedJob.title }}</h2>
          <p class="mt-0.5 text-xs text-stone-500">{{ selectedJob.company || "Company unknown" }}</p>

          <template v-if="selectedJob.parsed">
            <div v-if="selectedJob.parsed.skills.length" class="mt-4">
              <h3 class="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
                Wanted skills
              </h3>
              <div class="mt-1.5 flex flex-wrap gap-1">
                <span
                  v-for="skill in selectedJob.parsed.skills"
                  :key="skill"
                  class="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600"
                >
                  {{ skill }}
                </span>
              </div>
            </div>
            <div v-if="selectedJob.parsed.requirements.length" class="mt-4">
              <h3 class="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
                Requirements
              </h3>
              <ul class="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-xs text-stone-600">
                <li v-for="r in selectedJob.parsed.requirements" :key="r">{{ r }}</li>
              </ul>
            </div>
          </template>
          <p v-else class="mt-3 text-xs text-stone-400">
            Not parsed yet —
            <RouterLink :to="`/jobs/${selectedJob.id}`" class="text-accent-700 hover:underline">
              parse it
            </RouterLink>
            for better context here.
          </p>
        </div>
        <div v-else class="stitched rounded-lg px-5 py-8 text-center text-sm text-stone-400">
          Pick a job to see its context here.
        </div>

        <div
          v-if="tailor.applicationId"
          class="rounded-lg border border-stone-200 bg-white px-5 py-4 text-xs text-stone-500"
        >
          Saved as application
          <RouterLink to="/applications" class="text-accent-700 hover:underline">
            in the tracker</RouterLink
          >. Edits here persist with “Save edits”.
        </div>
      </aside>

      <!-- Outputs -->
      <div class="flex min-w-0 flex-col gap-4">
        <div
          v-if="showEmptyState"
          class="stitched rounded-lg px-8 py-16 text-center"
        >
          <p class="font-display text-lg text-stone-600">Ready to tailor</p>
          <p class="mx-auto mt-2 max-w-md text-sm text-stone-400">
            Pick a profile and a job, then hit Generate. Output streams in live from your local
            model and every section stays editable.
          </p>
        </div>

        <template v-else>
          <OutputSection
            title="Match report"
            :status="tailor.parts.match.status"
            :error="tailor.parts.match.error"
            :buffer="tailor.parts.match.buffer"
            :can-regenerate="tailor.parts.match.status === 'done' || tailor.parts.match.status === 'error'"
            @regenerate="tailor.generate(['match'])"
          >
            <MatchReportCard v-if="tailor.match" :report="tailor.match" />
            <p v-else class="text-sm text-stone-400">Not generated yet.</p>
          </OutputSection>

          <OutputSection
            title="Tailored resume"
            :status="tailor.parts.resume.status"
            :error="tailor.parts.resume.error"
            :buffer="tailor.parts.resume.buffer"
            :can-regenerate="tailor.parts.resume.status === 'done' || tailor.parts.resume.status === 'error'"
            @regenerate="tailor.generate(['resume'])"
          >
            <TailoredResumeCard v-if="tailor.resume" v-model="tailor.resume" />
            <p v-else class="text-sm text-stone-400">Not generated yet.</p>
          </OutputSection>

          <OutputSection
            title="Cover letter"
            :status="tailor.parts.coverLetter.status"
            :error="tailor.parts.coverLetter.error"
            :buffer="tailor.parts.coverLetter.buffer"
            hide-stream
            :can-regenerate="tailor.parts.coverLetter.status === 'done' || tailor.parts.coverLetter.status === 'error'"
            @regenerate="tailor.generate(['coverLetter'])"
          >
            <div v-if="tailor.coverLetter || tailor.parts.coverLetter.status === 'generating'">
              <textarea
                v-model="tailor.coverLetter"
                :rows="14"
                :readonly="tailor.parts.coverLetter.status === 'generating'"
                class="w-full rounded-md border border-stone-200 bg-stone-50 px-4 py-3 text-sm leading-relaxed focus:border-accent-500 focus:bg-white focus:ring-1 focus:ring-accent-500 focus:outline-none"
              />
              <div class="mt-1 flex items-baseline justify-between gap-4">
                <p class="text-[11px] text-stone-400">
                  Free text — unlike the resume, this is not mechanically fact-checked. Read it
                  before sending.
                </p>
                <p class="shrink-0 text-[11px] text-stone-400">
                  {{ tailor.coverLetter.split(/\s+/).filter(Boolean).length }} words
                </p>
              </div>
            </div>
            <p v-else class="text-sm text-stone-400">Not generated yet.</p>
          </OutputSection>

          <OutputSection
            title="Screening answers"
            :status="tailor.parts.answers.status"
            :error="tailor.parts.answers.error"
            :buffer="tailor.parts.answers.buffer"
            :can-regenerate="
              tailor.questions.length > 0 &&
              (tailor.parts.answers.status === 'done' || tailor.parts.answers.status === 'error')
            "
            @regenerate="tailor.generate(['answers'])"
          >
            <AnswersCard v-if="tailor.answers.length" v-model="tailor.answers" />
            <p v-else class="text-sm text-stone-400">
              Add screening questions above to generate answers.
            </p>
          </OutputSection>

          <div class="flex items-center justify-end gap-3">
            <span v-if="tailor.savedAt" class="text-xs text-accent-700">Edits saved ✓</span>
            <button
              type="button"
              class="rounded-md bg-accent-700 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800 disabled:opacity-50"
              :disabled="!tailor.applicationId || tailor.saving || tailor.generating"
              @click="tailor.saveEdits()"
            >
              {{ tailor.saving ? "Saving…" : "Save edits" }}
            </button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
