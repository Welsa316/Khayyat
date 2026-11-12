<script setup lang="ts">
import { computed, reactive } from "vue";
import ConfirmDialog from "../ConfirmDialog.vue";
import { api } from "../../lib/api";
import { useAction } from "../../lib/use-async";

// An uncertain submission: Submit was clicked but no confirmation was captured.
// "Received" records evidence (that is what moves it to submitted) and closes the
// verification request; "Not received" sends it back to ready for submission.
const props = defineProps<{ applicationId: string; actionId?: string | null; employer: string | null; jobTitle: string | null; stacked?: boolean }>();
const emit = defineEmits<{ changed: [message: string] }>();

const received = useAction();
const missing = useAction();
const yes = reactive({ open: false, kind: "confirmation_email", referenceCode: "", notes: "" });
const no = reactive({ open: false, note: "" });

const EVIDENCE_KINDS = [
  ["confirmation_email", "Confirmation email"],
  ["confirmation_page", "Confirmation page"],
  ["ats_reference", "Employer portal reference"],
  ["screenshot", "Screenshot"],
  ["other", "Other"],
] as const;

const role = computed(() => `${props.jobTitle ?? "this role"}${props.employer ? ` at ${props.employer}` : ""}`);
const yesReady = computed(() => Boolean(yes.referenceCode.trim() || yes.notes.trim()));
const noReady = computed(() => no.note.trim().length >= 3);

async function confirmReceived() {
  const ok = await received.run(async () => {
    await api.post(`/applications/${props.applicationId}/submission`, {
      evidence: {
        kind: yes.kind,
        ...(yes.referenceCode.trim() ? { referenceCode: yes.referenceCode.trim() } : {}),
        ...(yes.notes.trim() ? { notes: yes.notes.trim() } : {}),
      },
    });
    if (props.actionId) await api.post(`/human-actions/${props.actionId}/resolve`, { note: "Confirmed received; evidence recorded." }).catch(() => undefined);
    return true;
  });
  if (!ok) return;
  Object.assign(yes, { open: false, referenceCode: "", notes: "" });
  emit("changed", `Recorded as submitted to ${props.employer ?? "the employer"}, with your evidence.`);
}

async function confirmNotReceived() {
  const ok = await missing.run(() => api.post(`/applications/${props.applicationId}/not-submitted`, { note: no.note.trim() }));
  if (ok === undefined) return;
  Object.assign(no, { open: false, note: "" });
  emit("changed", "Marked as not received. The application is back at ready for submission.");
}
</script>

<template>
  <div class="flex gap-2" :class="stacked ? 'flex-col' : 'flex-wrap'">
    <button class="btn btn-primary justify-center" type="button" @click="received.error.value = null; yes.open = true">Confirm it was received</button>
    <button class="btn justify-center" type="button" @click="missing.error.value = null; no.open = true">It was not received</button>
  </div>

  <ConfirmDialog
    :open="yes.open"
    :title="`Confirm ${employer ?? 'the employer'} received it`"
    confirm-label="Record as submitted"
    :confirm-disabled="!yesReady"
    :pending="received.pending.value"
    :error="received.error.value"
    @confirm="confirmReceived"
    @cancel="yes.open = false"
  >
    <p>Record what shows that <strong class="text-ink">{{ role }}</strong> arrived. The application is then marked submitted and verified.</p>
    <label class="block"><span class="label">Evidence</span>
      <select v-model="yes.kind" class="field mt-1 w-full"><option v-for="[v, l] in EVIDENCE_KINDS" :key="v" :value="v">{{ l }}</option></select>
    </label>
    <label class="block"><span class="label">Reference or confirmation number</span>
      <input v-model="yes.referenceCode" class="field num mt-1 w-full" type="text" maxlength="200" />
    </label>
    <label class="block"><span class="label">What you saw</span>
      <textarea v-model="yes.notes" class="field mt-1 w-full" rows="2" maxlength="2000" placeholder="For example: confirmation email from the employer on Nov 12" />
    </label>
    <p class="text-[12px] text-ink-3">A reference number or a description is required.</p>
  </ConfirmDialog>

  <ConfirmDialog
    :open="no.open"
    :title="`${employer ?? 'The employer'} did not receive it`"
    confirm-label="Mark as not received"
    tone="danger"
    :confirm-disabled="!noReady"
    :pending="missing.pending.value"
    :error="missing.error.value"
    @confirm="confirmNotReceived"
    @cancel="no.open = false"
  >
    <p>The application for <strong class="text-ink">{{ role }}</strong> goes back to ready for submission and is handled under the same submission policy as any other ready application.</p>
    <label class="block"><span class="label">How you checked (required)</span>
      <textarea v-model="no.note" class="field mt-1 w-full" rows="2" maxlength="500" placeholder="For example: no email, and the portal shows no application" />
    </label>
  </ConfirmDialog>
</template>
