<script setup lang="ts">
import type { ApplicationDetailDto } from "@ra/shared/api-types";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import ErrorBanner from "../components/ErrorBanner.vue";
import RoutingPill from "../components/RoutingPill.vue";
import ScoreValue from "../components/ScoreValue.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import AppBrowserResult from "../components/application/AppBrowserResult.vue";
import AppControls from "../components/application/AppControls.vue";
import AppDocuments from "../components/application/AppDocuments.vue";
import AppFormPlan from "../components/application/AppFormPlan.vue";
import AppHistory from "../components/application/AppHistory.vue";
import AppQaReview from "../components/application/AppQaReview.vue";
import AppResearch from "../components/application/AppResearch.vue";
import AppSubmission from "../components/application/AppSubmission.vue";
import AppTasks from "../components/application/AppTasks.vue";
import ReconcileSubmission from "../components/autonomy/ReconcileSubmission.vue";
import SubmissionDecision from "../components/autonomy/SubmissionDecision.vue";
import { api } from "../lib/api";
import { dateTime, relative, where } from "../lib/format";
import { applicationTone, hostOf, isSafeExternalUrl, statusLabel } from "../lib/pipeline";
import { interviewPrepMarkdown } from "../lib/autonomy";
import MarkdownView from "../components/MarkdownView.vue";
import { useAsync } from "../lib/use-async";

const route = useRoute();
const id = computed(() => String(route.params.id));
const { data, error, loading, reload } = useAsync(() => api.get<ApplicationDetailDto>(`/applications/${id.value}`), { refreshMs: 20_000 });
watch(id, () => reload());

const app = computed(() => data.value?.application ?? null);
const LANE_LABEL: Record<string, string> = { automated: "Automated lane", browser: "Browser lane", human: "Manual lane" };
const decided = ref<string | null>(null);
watch(id, () => (decided.value = null));
async function onDecided(message: string) {
  decided.value = message;
  await reload(true);
}
const verificationAction = computed(() => data.value?.openActions.find((a) => a.kind === "submission_verification") ?? null);
/** Newest interview preparation brief, when the interview-prep agent has written one. */
const interviewPrep = computed(() => data.value?.documents.filter((d) => d.kind === "interview_prep").sort((a, b) => b.version - a.version)[0] ?? null);
const interviewPrepMd = computed(() => (interviewPrep.value ? interviewPrepMarkdown(interviewPrep.value.structured) : null));
// The brief is stored as text only (no PDF/HTML file), so it is rendered here rather than listed with the files.
const fileDocuments = computed(() => data.value?.documents.filter((d) => d.kind !== "interview_prep") ?? []);
const showBrowser = computed(() => Boolean(data.value && (data.value.browserResult || data.value.browserPrepApprovedAt || data.value.can.approveBrowserPrep)));
</script>

<template>
  <RouterLink to="/pipeline" class="text-[13px] text-ink-3 hover:text-ink">← Pipeline</RouterLink>
  <ErrorBanner :message="error" class="mt-3" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" class="mt-4" />

  <template v-else-if="data && app">
    <header class="mt-3 mb-6">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h1 class="text-[22px] leading-tight font-semibold tracking-[-0.02em] break-words sm:text-[26px]">{{ app.jobTitle }}</h1>
          <p class="mt-1 text-[14px] text-ink-2">
            <RouterLink :to="`/jobs/${app.jobId}`" class="hover:text-accent hover:underline">{{ app.employer }}</RouterLink>
            · {{ where(data.job) }}<span v-if="data.job.salaryLabel"> · <span class="num">{{ data.job.salaryLabel }}</span></span>
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <UiPill :tone="applicationTone(app.status)">{{ statusLabel(app.status) }}</UiPill>
            <RoutingPill :routing="app.routing" />
            <UiPill v-if="app.lane">{{ LANE_LABEL[app.lane] ?? app.lane }}</UiPill>
            <UiPill v-if="app.isTest" tone="warn">test fixture</UiPill>
            <span class="text-[12px] text-ink-3">since {{ relative(app.statusChangedAt) }}</span>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-4">
          <ScoreValue :score="app.qualificationScore" size="lg" />
          <a v-if="isSafeExternalUrl(app.applicationUrl)" :href="app.applicationUrl" target="_blank" rel="noopener noreferrer" class="btn" :title="hostOf(app.applicationUrl)">Open employer form ↗</a>
        </div>
      </div>
      <div class="mt-4 rounded-[10px] border px-4 py-3" :class="app.blockedReason ? 'border-danger/30 bg-danger-soft' : 'border-line bg-surface'">
        <p class="label">Next step</p>
        <p class="mt-1 text-[14px] leading-relaxed text-ink">{{ app.nextStep }}</p>
        <p v-if="app.blockedReason" class="mt-1 text-[13px] text-danger">{{ app.blockedReason }}</p>
        <p v-else-if="app.lastError" class="mt-1 text-[13px] text-warn">Last error: {{ app.lastError }}</p>
        <p v-if="app.lastCompletedStep" class="mt-1 text-[12px] text-ink-3">Last completed step: {{ app.lastCompletedStep }} · <span class="num">{{ app.documentRevisions }}</span> document {{ app.documentRevisions === 1 ? "revision" : "revisions" }}</p>
      </div>
    </header>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_380px]">
      <div class="min-w-0 space-y-6">
        <section v-if="data.openActions.length" class="space-y-3" aria-label="Open requests">
          <article v-for="a in data.openActions" :key="a.id" class="rounded-[10px] border border-warn/30 bg-warn-soft p-4 text-warn">
            <div class="flex flex-wrap items-center gap-2">
              <UiPill :tone="a.priority === 'high' ? 'danger' : 'warn'">{{ a.priority }}</UiPill>
              <h2 class="text-[14px] font-semibold">{{ a.title }}</h2>
            </div>
            <p v-if="a.requiredAction" class="mt-2 text-[13.5px] leading-relaxed font-medium">{{ a.requiredAction }}</p>
            <p v-else class="mt-2 text-[13px] leading-relaxed whitespace-pre-line">{{ a.detail }}</p>
            <p v-if="a.resumeInstructions" class="mt-1.5 text-[12.5px] leading-relaxed">When it is done: {{ a.resumeInstructions }}</p>
            <RouterLink to="/actions" class="mt-2 inline-block text-[13px] font-medium underline">Resolve in Needs you</RouterLink>
          </article>
        </section>
        <section v-if="interviewPrep" class="card p-5" aria-labelledby="prep-h">
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="prep-h" class="text-[15px] font-semibold">Interview preparation</h2>
            <p class="text-[12px] text-ink-3">v<span class="num">{{ interviewPrep.version }}</span> · {{ interviewPrep.modelUsed ?? "model not recorded" }} · {{ dateTime(interviewPrep.createdAt) }}</p>
          </div>
          <MarkdownView v-if="interviewPrepMd" class="mt-3" :source="interviewPrepMd" />
          <p v-else class="mt-2 text-[13px] text-ink-3">The brief exists but its content could not be read.</p>
        </section>
        <AppDocuments :documents="fileDocuments" />
        <AppQaReview :reviews="data.qaReviews" />
        <AppFormPlan :application-id="app.id" :plan="data.formPlan" :can-answer="data.can.answerQuestions" @changed="reload(true)" />
        <AppBrowserResult v-if="showBrowser" :result="data.browserResult" :approved-at="data.browserPrepApprovedAt" />
        <AppResearch :research="data.research" />
        <AppTasks :tasks="data.tasks" />
      </div>
      <aside class="min-w-0 space-y-6">
        <p v-if="decided" class="rounded-[10px] bg-ok-soft px-4 py-3 text-[13px] leading-relaxed text-ok" role="status">{{ decided }}</p>
        <section v-if="app.status === 'ready_for_submission'" class="card p-5" aria-labelledby="submit-h">
          <h2 id="submit-h" class="text-[15px] font-semibold">Submission</h2>
          <p class="mt-1.5 mb-3 text-[13px] leading-relaxed text-ink-2">Approve to let the agency submit it from the prepared browser, or submit it yourself and record the confirmation below.</p>
          <SubmissionDecision :application-id="app.id" :employer="app.employer" :job-title="app.jobTitle" stacked @changed="onDecided" />
        </section>
        <section v-else-if="app.status === 'submission_unverified'" class="card border-warn/40 p-5" aria-labelledby="reconcile-h">
          <h2 id="reconcile-h" class="text-[15px] font-semibold">Did it go through?</h2>
          <p class="mt-1.5 mb-3 text-[13px] leading-relaxed text-ink-2">Submit was recorded but no confirmation was captured. Check your email or the employer's portal.</p>
          <ReconcileSubmission :application-id="app.id" :action-id="verificationAction?.id ?? null" :employer="app.employer" :job-title="app.jobTitle" stacked @changed="onDecided" />
        </section>
        <AppControls :application-id="app.id" :can="data.can" @changed="reload(true)" />
        <AppSubmission :application-id="app.id" :evidence="data.evidence" :can-record="data.can.recordSubmission" @changed="reload(true)" />
        <AppHistory :events="data.events" />
      </aside>
    </div>
  </template>
</template>
