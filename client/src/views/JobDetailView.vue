<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { JobDto } from "@khayyat/shared";
import SectionCard from "../components/ui/SectionCard.vue";
import { useJobsStore } from "../stores/jobs";

const route = useRoute();
const router = useRouter();
const jobs = useJobsStore();

const jobId = typeof route.params.id === "string" ? route.params.id : "";
const job = ref<JobDto | null>(null);
const loaded = ref(false);
const showRaw = ref(false);

onMounted(async () => {
  job.value = await jobs.fetchOne(jobId);
  loaded.value = true;
  // Arriving from "Save & parse" — kick the parse off right away.
  if (job.value && route.query.parse === "1") {
    router.replace({ path: route.path });
    await runParse();
  }
});

async function runParse() {
  if (!job.value) return;
  const updated = await jobs.parse(job.value.id);
  if (updated) job.value = updated;
}

const parsedSections = [
  { key: "requirements" as const, label: "Requirements" },
  { key: "responsibilities" as const, label: "Responsibilities" },
];
</script>

<template>
  <div class="mx-auto max-w-4xl px-8 py-10">
    <RouterLink to="/jobs" class="text-xs text-stone-400 hover:text-stone-600">← All jobs</RouterLink>

    <p v-if="loaded && !job" class="mt-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      Job not found.
    </p>

    <template v-else-if="job">
      <div class="mt-2 flex items-end justify-between gap-4">
        <div>
          <h1 class="font-display text-2xl font-semibold tracking-tight">{{ job.title }}</h1>
          <p class="mt-1 text-sm text-stone-500">
            {{ job.company || "Company unknown" }}
            <template v-if="job.sourceUrl">
              · <a :href="job.sourceUrl" target="_blank" rel="noreferrer" class="text-accent-700 hover:underline">posting ↗</a>
            </template>
          </p>
        </div>
        <div class="flex gap-2">
          <button
            type="button"
            class="rounded-md border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-50"
            :disabled="jobs.parsingId === job.id"
            @click="runParse"
          >
            <span v-if="jobs.parsingId === job.id" class="inline-flex items-center gap-2">
              <span class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-stone-300 border-t-stone-600" />
              Parsing…
            </span>
            <span v-else>{{ job.parsed ? "Re-parse" : "Parse" }}</span>
          </button>
          <RouterLink
            :to="{ path: '/tailor', query: { jobId: job.id } }"
            class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800"
          >
            Tailor for this job
          </RouterLink>
        </div>
      </div>

      <p v-if="jobs.parseError" class="mt-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
        {{ jobs.parseError }}
      </p>

      <div v-if="job.parsed" class="mt-6 flex flex-col gap-4">
        <div class="grid grid-cols-2 gap-4">
          <SectionCard v-for="section in parsedSections" :key="section.key" :title="section.label">
            <ul
              v-if="(job.parsed[section.key] ?? []).length"
              class="flex list-disc flex-col gap-1.5 pl-4 text-sm text-stone-700"
            >
              <li v-for="(item, i) in job.parsed[section.key]" :key="i">{{ item }}</li>
            </ul>
            <p v-else class="text-sm text-stone-400">Nothing extracted.</p>
          </SectionCard>
        </div>

        <SectionCard title="Skills & keywords">
          <div v-if="job.parsed.skills.length" class="flex flex-wrap gap-1.5">
            <span
              v-for="skill in job.parsed.skills"
              :key="skill"
              class="rounded-full bg-accent-100 px-2.5 py-1 text-xs font-medium text-accent-800"
            >
              {{ skill }}
            </span>
          </div>
          <div v-if="job.parsed.keywords.length" class="mt-3 flex flex-wrap gap-1.5">
            <span
              v-for="keyword in job.parsed.keywords"
              :key="keyword"
              class="rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-600"
            >
              {{ keyword }}
            </span>
          </div>
          <p
            v-if="!job.parsed.skills.length && !job.parsed.keywords.length"
            class="text-sm text-stone-400"
          >
            Nothing extracted.
          </p>
        </SectionCard>
      </div>

      <div
        v-else-if="jobs.parsingId !== job.id"
        class="stitched mt-6 rounded-lg px-6 py-10 text-center text-sm text-stone-400"
      >
        Not parsed yet — hit Parse to extract requirements, skills, and keywords locally.
      </div>

      <div class="mt-6">
        <button
          type="button"
          class="text-xs font-medium text-stone-400 hover:text-stone-600"
          @click="showRaw = !showRaw"
        >
          {{ showRaw ? "Hide" : "Show" }} original posting text
        </button>
        <pre
          v-if="showRaw"
          class="mt-2 rounded-lg border border-stone-200 bg-white px-5 py-4 text-xs leading-relaxed whitespace-pre-wrap text-stone-600"
          >{{ job.rawText }}</pre
        >
      </div>
    </template>
  </div>
</template>
