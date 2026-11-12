<script setup lang="ts">
import { reactive, ref } from "vue";
import ConfirmDialog from "../ConfirmDialog.vue";
import { api } from "../../lib/api";
import { useAction } from "../../lib/use-async";

// Approve or reject one application's submission. Approving is never one click:
// a dialog names the employer and the role before anything is sent to the API.
const props = defineProps<{ applicationId: string; employer: string | null; jobTitle: string | null; stacked?: boolean }>();
const emit = defineEmits<{ changed: [message: string] }>();

const approve = useAction();
const reject = useAction();
const approveOpen = ref(false);
const rejectForm = reactive({ open: false, note: "" });
const done = ref<string | null>(null);

const role = () => `${props.jobTitle ?? "this role"}${props.employer ? ` at ${props.employer}` : ""}`;

function openApprove() {
  approve.error.value = null;
  approveOpen.value = true;
}
function openReject() {
  reject.error.value = null;
  rejectForm.open = true;
}

async function sendApprove() {
  const res = await approve.run(() => api.post<{ ok: boolean; reason: string }>(`/applications/${props.applicationId}/approve-submission`, {}));
  if (!res) return; // the 409 reason stays in the dialog, verbatim
  approveOpen.value = false;
  done.value = `Approved. The submission is queued for the Mac worker (${res.reason}). It counts as submitted only once the employer's confirmation is captured.`;
  emit("changed", done.value);
}

async function sendReject() {
  const res = await reject.run(() => api.post(`/applications/${props.applicationId}/reject-submission`, { note: rejectForm.note.trim() }));
  if (res === undefined) return;
  Object.assign(rejectForm, { open: false, note: "" });
  done.value = "Rejected and logged. Nothing was submitted; the application stays ready for you to submit by hand or withdraw.";
  emit("changed", done.value);
}
</script>

<template>
  <div>
    <p v-if="done" class="mb-2 rounded-lg bg-ok-soft px-3 py-2 text-[12.5px] leading-relaxed text-ok" role="status">{{ done }}</p>
    <div class="flex gap-2" :class="stacked ? 'flex-col' : 'flex-wrap'">
      <button class="btn btn-primary justify-center" type="button" :disabled="approve.pending.value" @click="openApprove">Approve submission</button>
      <button class="btn justify-center" type="button" :disabled="reject.pending.value" @click="openReject">Reject</button>
    </div>

    <ConfirmDialog
      :open="approveOpen"
      :title="`Approve submission to ${employer ?? 'this employer'}?`"
      confirm-label="Approve and submit"
      :pending="approve.pending.value"
      :error="approve.error.value"
      @confirm="sendApprove"
      @cancel="approveOpen = false"
    >
      <p>The agency will submit your application for <strong class="text-ink">{{ role() }}</strong> with the QA-passed documents and the answers in the form plan.</p>
      <p>The policy engine checks the rollout stage, the submission policy and any unanswered questions first. If it refuses, nothing is submitted and its reason appears here.</p>
    </ConfirmDialog>

    <ConfirmDialog
      :open="rejectForm.open"
      :title="`Reject submission to ${employer ?? 'this employer'}?`"
      confirm-label="Reject submission"
      tone="danger"
      :pending="reject.pending.value"
      :error="reject.error.value"
      @confirm="sendReject"
      @cancel="rejectForm.open = false"
    >
      <p>The agency will not submit <strong class="text-ink">{{ role() }}</strong>. The decision goes into the authorization log.</p>
      <label class="block"><span class="label">Reason (optional)</span>
        <textarea v-model="rejectForm.note" class="field mt-1 w-full" rows="2" maxlength="500" />
      </label>
    </ConfirmDialog>
  </div>
</template>
