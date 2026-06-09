<script setup lang="ts">
import { onMounted } from "vue";
import { useJobsStore } from "../stores/jobs";

const jobs = useJobsStore();

onMounted(() => {
  jobs.fetchAll();
});
</script>

<template>
  <div class="mx-auto max-w-5xl px-8 py-10">
    <div class="flex items-end justify-between">
      <div>
        <h1 class="font-display text-2xl font-semibold tracking-tight">Jobs</h1>
        <p class="mt-1 text-sm text-stone-500">
          Paste a posting once — parse it, then tailor against it as often as you like.
        </p>
      </div>
      <RouterLink
        to="/jobs/new"
        class="rounded-md bg-accent-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-800"
      >
        Add job
      </RouterLink>
    </div>

    <p v-if="jobs.error" class="mt-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ jobs.error }}
    </p>

    <div
      v-else-if="!jobs.loading && jobs.jobs.length === 0"
      class="stitched mt-10 rounded-lg px-8 py-16 text-center"
    >
      <p class="font-display text-lg text-stone-600">No jobs yet</p>
      <p class="mx-auto mt-2 max-w-md text-sm text-stone-400">
        Paste the text of a job posting you care about. Khayyat extracts requirements, skills,
        and keywords so tailoring has something to aim at.
      </p>
      <RouterLink
        to="/jobs/new"
        class="mt-6 inline-block rounded-md bg-accent-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-800"
      >
        Add your first job
      </RouterLink>
    </div>

    <div v-else class="mt-8 flex flex-col gap-3">
      <RouterLink
        v-for="job in jobs.jobs"
        :key="job.id"
        :to="`/jobs/${job.id}`"
        class="group flex items-center justify-between rounded-lg border border-stone-200 bg-white px-5 py-4 transition-all hover:border-accent-300 hover:shadow-sm"
      >
        <div>
          <h2 class="font-medium text-stone-900 group-hover:text-accent-800">{{ job.title }}</h2>
          <p class="mt-0.5 text-sm text-stone-500">
            {{ job.company || "Company unknown" }} ·
            {{ new Date(job.createdAt).toLocaleDateString() }}
          </p>
        </div>
        <span
          class="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
          :class="job.parsed ? 'bg-accent-100 text-accent-800' : 'bg-stone-100 text-stone-500'"
        >
          {{ job.parsed ? "parsed" : "not parsed" }}
        </span>
      </RouterLink>
    </div>
  </div>
</template>
