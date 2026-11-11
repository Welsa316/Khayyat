<script setup lang="ts">
import type { EvidenceDto } from "@ra/shared/api-types";
import { reactive } from "vue";
import ErrorBanner from "../ErrorBanner.vue";
import { api } from "../../lib/api";
import { dateTime, humanize } from "../../lib/format";
import { hostOf, isSafeExternalUrl } from "../../lib/pipeline";
import { useAction } from "../../lib/use-async";

const props = defineProps<{ applicationId: string; evidence: EvidenceDto[]; canRecord: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const action = useAction();

const EVIDENCE_KINDS = [
  ["confirmation_page", "Confirmation page"],
  ["confirmation_email", "Confirmation email"],
  ["screenshot", "Screenshot"],
  ["ats_reference", "ATS reference number"],
  ["other", "Other"],
] as const;
const VIA = [
  ["manual", "I submitted it myself"],
  ["browser_assisted", "Submitted from the prepared browser"],
  ["email", "Sent by email"],
] as const;

const form = reactive({ noEvidence: false, kind: "confirmation_email", referenceCode: "", uri: "", notes: "", via: "manual" });

async function record() {
  const evidence = form.noEvidence
    ? null
    : {
        kind: form.kind,
        ...(form.referenceCode.trim() ? { referenceCode: form.referenceCode.trim() } : {}),
        ...(form.uri.trim() ? { uri: form.uri.trim() } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
      };
  const ok = await action.run(() => api.post(`/applications/${props.applicationId}/submission`, { evidence, via: form.via }));
  if (ok !== undefined) {
    Object.assign(form, { noEvidence: false, referenceCode: "", uri: "", notes: "" });
    emit("changed");
  }
}
</script>

<template>
  <section class="card p-5" aria-labelledby="evidence-h">
    <h2 id="evidence-h" class="text-[15px] font-semibold">Submission evidence</h2>
    <p v-if="!evidence.length" class="mt-2 text-[13px] text-ink-3">No evidence recorded.</p>
    <ul v-else class="mt-3 space-y-2">
      <li v-for="e in evidence" :key="e.id" class="rounded-lg border border-line px-3 py-2 text-[13px]">
        <p class="font-medium">{{ humanize(e.kind) }}<span v-if="e.referenceCode" class="num font-normal text-ink-2"> · {{ e.referenceCode }}</span></p>
        <p v-if="e.uri" class="mt-0.5 truncate text-[12.5px]">
          <a v-if="isSafeExternalUrl(e.uri)" :href="e.uri" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">{{ hostOf(e.uri) }}</a>
          <span v-else class="text-ink-2">{{ e.uri }}</span>
        </p>
        <p v-if="e.notes" class="mt-0.5 text-[12.5px] leading-relaxed text-ink-2">{{ e.notes }}</p>
        <p class="mt-0.5 text-[11.5px] text-ink-3">{{ humanize(e.recordedBy) }} · {{ dateTime(e.capturedAt) }}</p>
      </li>
    </ul>

    <form v-if="canRecord" class="mt-4 space-y-3 border-t border-line pt-4" @submit.prevent="record">
      <h3 class="text-[13.5px] font-semibold">Record submission</h3>
      <label class="block"><span class="label">How</span>
        <select v-model="form.via" class="field mt-1 w-full"><option v-for="[v, l] in VIA" :key="v" :value="v">{{ l }}</option></select>
      </label>
      <label class="flex items-start gap-2 text-[13px] text-ink-2">
        <input v-model="form.noEvidence" type="checkbox" class="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
        <span>I have no evidence yet</span>
      </label>
      <p v-if="form.noEvidence" class="rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] leading-relaxed text-warn">
        Without evidence the application is recorded as "submission unverified". Add the confirmation email or reference later to mark it verified.
      </p>
      <template v-else>
        <label class="block"><span class="label">Evidence</span>
          <select v-model="form.kind" class="field mt-1 w-full"><option v-for="[v, l] in EVIDENCE_KINDS" :key="v" :value="v">{{ l }}</option></select>
        </label>
        <label class="block"><span class="label">Reference or confirmation number</span>
          <input v-model="form.referenceCode" class="field num mt-1 w-full" type="text" maxlength="200" />
        </label>
        <label class="block"><span class="label">Link</span>
          <input v-model="form.uri" class="field mt-1 w-full" type="url" maxlength="1000" placeholder="https://" />
        </label>
        <label class="block"><span class="label">Notes</span>
          <textarea v-model="form.notes" class="field mt-1 w-full" rows="2" maxlength="2000" />
        </label>
      </template>
      <ErrorBanner :message="action.error.value" />
      <button class="btn btn-primary w-full justify-center" type="submit" :disabled="action.pending.value">{{ action.pending.value ? "Recording" : "Record submission" }}</button>
    </form>
  </section>
</template>
