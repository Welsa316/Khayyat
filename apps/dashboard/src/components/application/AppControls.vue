<script setup lang="ts">
import type { ApplicationDetailDto } from "@ra/shared/api-types";
import { reactive, ref } from "vue";
import ErrorBanner from "../ErrorBanner.vue";
import { api } from "../../lib/api";
import { useAction } from "../../lib/use-async";

const props = defineProps<{ applicationId: string; can: ApplicationDetailDto["can"] }>();
const emit = defineEmits<{ changed: [] }>();
const action = useAction();

const OUTCOMES = [
  ["employer_responded", "Employer responded"],
  ["interview_requested", "Interview requested"],
  ["rejected_by_employer", "Rejected by employer"],
  ["offer_received", "Offer received"],
] as const;

const regenerate = reactive({ open: false, note: "" });
const withdraw = reactive({ open: false, reason: "" });
const outcome = reactive({ status: "employer_responded", note: "" });
const done = ref<string | null>(null);

async function post(path: string, body: unknown, message: string) {
  done.value = null;
  const ok = await action.run(() => api.post(`/applications/${props.applicationId}/${path}`, body));
  if (ok !== undefined) {
    done.value = message;
    emit("changed");
  }
  return ok !== undefined;
}

async function approve() {
  await post("approve-browser", {}, "Browser preparation approved. The Mac worker picks it up next.");
}
async function sendRegenerate() {
  if (await post("regenerate", { note: regenerate.note.trim() }, "New documents are being written.")) Object.assign(regenerate, { open: false, note: "" });
}
async function sendWithdraw() {
  if (await post("withdraw", { reason: withdraw.reason.trim() }, "Application withdrawn.")) Object.assign(withdraw, { open: false, reason: "" });
}
async function sendOutcome() {
  if (await post("outcome", { status: outcome.status, note: outcome.note.trim() }, "Outcome recorded.")) outcome.note = "";
}

const any = () => props.can.approveBrowserPrep || props.can.regenerate || props.can.withdraw || props.can.recordOutcome;
</script>

<template>
  <section class="card p-5" aria-labelledby="controls-h">
    <h2 id="controls-h" class="text-[15px] font-semibold">Decisions</h2>
    <p v-if="!any()" class="mt-2 text-[13px] text-ink-3">Nothing to decide at this step. The pipeline moves on its own until it needs you.</p>
    <ErrorBanner :message="action.error.value" class="mt-3" />
    <p v-if="done" class="mt-3 rounded-lg bg-ok-soft px-3 py-2 text-[12.5px] text-ok" role="status">{{ done }}</p>

    <div v-if="can.approveBrowserPrep" class="mt-4">
      <button class="btn btn-primary w-full justify-center" type="button" :disabled="action.pending.value" @click="approve">Approve browser preparation</button>
      <p class="mt-1.5 text-[12px] leading-relaxed text-ink-3">The Mac worker opens the employer form, fills it from the plan and uploads the documents. It stops before Submit.</p>
    </div>

    <div v-if="can.recordOutcome" class="mt-4 space-y-2 border-t border-line pt-4">
      <h3 class="text-[13.5px] font-semibold">Record what the employer did</h3>
      <label class="block"><span class="label">Outcome</span>
        <select v-model="outcome.status" class="field mt-1 w-full"><option v-for="[v, l] in OUTCOMES" :key="v" :value="v">{{ l }}</option></select>
      </label>
      <label class="block"><span class="label">Note</span><textarea v-model="outcome.note" class="field mt-1 w-full" rows="2" maxlength="1000" /></label>
      <button class="btn w-full justify-center" type="button" :disabled="action.pending.value" @click="sendOutcome">Record outcome</button>
    </div>

    <div v-if="can.regenerate" class="mt-4 border-t border-line pt-4">
      <button v-if="!regenerate.open" class="btn w-full justify-center" type="button" @click="regenerate.open = true">Regenerate documents</button>
      <form v-else class="space-y-2" @submit.prevent="sendRegenerate">
        <label class="block"><span class="label">What should change</span>
          <textarea v-model="regenerate.note" class="field mt-1 w-full" rows="3" maxlength="1000" placeholder="For example: lead with the support desk work" />
        </label>
        <p class="text-[12px] text-ink-3">This writes new versions, clears the form plan and runs QA again.</p>
        <div class="flex gap-2">
          <button class="btn btn-primary flex-1 justify-center" type="submit" :disabled="action.pending.value">Regenerate</button>
          <button class="btn btn-quiet" type="button" @click="regenerate.open = false">Cancel</button>
        </div>
      </form>
    </div>

    <div v-if="can.withdraw" class="mt-4 border-t border-line pt-4">
      <button v-if="!withdraw.open" class="btn btn-danger w-full justify-center" type="button" @click="withdraw.open = true">Withdraw application</button>
      <form v-else class="space-y-2" @submit.prevent="sendWithdraw">
        <label class="block"><span class="label">Reason</span><input v-model="withdraw.reason" class="field mt-1 w-full" type="text" maxlength="500" /></label>
        <p class="text-[12px] text-danger">Withdrawing cancels queued work and closes open requests. It cannot be undone.</p>
        <div class="flex gap-2">
          <button class="btn btn-danger flex-1 justify-center" type="submit" :disabled="action.pending.value">Confirm withdrawal</button>
          <button class="btn btn-quiet" type="button" @click="withdraw.open = false">Keep it</button>
        </div>
      </form>
    </div>
  </section>
</template>
