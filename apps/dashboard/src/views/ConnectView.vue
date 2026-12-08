<script setup lang="ts">
import type { ConnectionRequestDto } from "@ra/shared/api-types";
import { computed, reactive, ref, watch } from "vue";
import { useRoute } from "vue-router";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { api } from "../lib/api";
import { useAction, useAsync } from "../lib/use-async";

// Consent for a remote agent (Claude or ChatGPT connector). Reached from the
// connector's own sign-in flow; approving creates or updates its executor
// with exactly the task kinds ticked here.

const route = useRoute();
const id = computed(() => String(route.params.id));
const request = useAsync(() => api.get<ConnectionRequestDto>(`/oauth/requests/${id.value}`));

const SCOPES = [
  { key: "agency.read", label: "Read status and context", body: "Queue and agent status, your shortlist, application context and your verified candidate facts (contact details excluded)." },
  { key: "agency.tasks", label: "Run the tasks ticked below", body: "Claim a task, return a result in the required format, or report that it failed. Results go through the same checks as the Mac worker's." },
  { key: "agency.propose", label: "Propose actions and job sources", body: "Suggestions land in Needs you and on the watchlist as proposals. Nothing takes effect until you approve it." },
] as const;
const NEVER = ["Submit an application or approve one", "Send email or contact an employer", "Open a browser or employer form", "Change settings, policies or its own access"];
const PROVIDERS = [
  { key: "anthropic", label: "Claude" },
  { key: "openai", label: "ChatGPT" },
  { key: "other", label: "Other" },
] as const;

const form = reactive<{ provider: "anthropic" | "openai" | "other"; kinds: string[]; scopes: string[] }>({ provider: "other", kinds: [], scopes: [] });
watch(
  () => request.data.value,
  (r) => {
    if (!r) return;
    const host = r.redirectHost;
    form.provider = (r.existing?.provider as typeof form.provider | undefined) ??
      (host === "claude.ai" ? "anthropic" : host === "chatgpt.com" ? "openai" : "other");
    form.kinds = r.existing?.allowedKinds ?? r.kinds.filter((k) => k.defaultAllowed).map((k) => k.kind);
    form.scopes = [...r.scopes];
  },
  { immediate: true },
);
const offered = computed(() => SCOPES.filter((s) => request.data.value?.scopes.includes(s.key)));
const canRunTasks = computed(() => form.scopes.includes("agency.tasks"));
const invalid = computed(() => {
  if (!form.scopes.length) return "Allow at least one kind of access, or deny the connection.";
  if (canRunTasks.value && !form.kinds.length) return "Tick at least one task, or untick “Run the tasks ticked below”.";
  return null;
});

const decision = useAction();
const done = ref<"approved" | "denied" | null>(null);
async function decide(verb: "approve" | "deny") {
  const body = verb === "approve" ? { provider: form.provider, allowedKinds: canRunTasks.value ? form.kinds : [], scopes: form.scopes } : {};
  const res = await decision.run(() => api.post<{ redirectTo: string }>(`/oauth/requests/${id.value}/${verb}`, body));
  if (!res) return;
  done.value = verb === "approve" ? "approved" : "denied";
  window.location.assign(res.redirectTo);
}
</script>

<template>
  <PageHeader title="Connect a remote agent" subtitle="An AI assistant is asking to work on your agency. Choose what it may do; you can revoke it any time under System." />
  <ErrorBanner :message="request.error.value" @retry="request.reload()" />
  <SkeletonRows v-if="request.loading.value && !request.data.value" :rows="5" />

  <section v-else-if="request.data.value?.expired" class="card max-w-2xl p-5" aria-labelledby="exp-h">
    <h2 id="exp-h" class="text-[15px] font-semibold">This request is no longer open</h2>
    <p class="mt-2 text-[13.5px] leading-relaxed text-ink-2">It expired or was already answered. Start the connection again from Claude or ChatGPT.</p>
  </section>

  <section v-else-if="done" class="card max-w-2xl p-5" role="status">
    <h2 class="text-[15px] font-semibold">{{ done === "approved" ? "Approved" : "Denied" }}</h2>
    <p class="mt-2 text-[13.5px] text-ink-2">Returning you to {{ request.data.value?.redirectHost }}…</p>
  </section>

  <form v-else-if="request.data.value" class="grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start" @submit.prevent="decide('approve')">
    <div class="space-y-6">
      <section class="card p-5" aria-labelledby="who-h">
        <h2 id="who-h" class="text-[15px] font-semibold">{{ request.data.value.clientName }}</h2>
        <p class="mt-1 text-[13px] text-ink-2">Will return to <span class="num font-medium text-ink">{{ request.data.value.redirectHost }}</span> after you decide.</p>
        <fieldset class="mt-4">
          <legend class="label">Provider</legend>
          <div class="mt-2 flex flex-wrap gap-x-5 gap-y-2">
            <label v-for="p in PROVIDERS" :key="p.key" class="flex items-center gap-2 text-[13.5px]">
              <input v-model="form.provider" type="radio" name="provider" :value="p.key" class="h-4 w-4 accent-[var(--accent)]" />
              {{ p.label }}
            </label>
          </div>
        </fieldset>
      </section>

      <section class="card p-5" aria-labelledby="access-h">
        <h2 id="access-h" class="text-[15px] font-semibold">Access</h2>
        <div class="mt-3 divide-y divide-line">
          <label v-for="s in offered" :key="s.key" class="flex items-start gap-3 py-3">
            <input v-model="form.scopes" type="checkbox" :value="s.key" class="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
            <span class="min-w-0">
              <span class="block text-[13.5px] font-medium">{{ s.label }}</span>
              <span class="mt-0.5 block text-[12.5px] leading-relaxed text-ink-3">{{ s.body }}</span>
            </span>
          </label>
        </div>
      </section>

      <section class="card p-5" aria-labelledby="kinds-h" :aria-disabled="!canRunTasks">
        <h2 id="kinds-h" class="text-[15px] font-semibold">Tasks it may run</h2>
        <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">Each task sends the listed information to {{ form.provider === "openai" ? "OpenAI" : form.provider === "anthropic" ? "Anthropic" : "the provider" }}. Email-based tasks are off unless you tick them.</p>
        <div class="mt-3 divide-y divide-line" :class="canRunTasks ? '' : 'opacity-60'">
          <label v-for="k in request.data.value.kinds" :key="k.kind" class="flex items-start gap-3 py-3">
            <input v-model="form.kinds" type="checkbox" :value="k.kind" :disabled="!canRunTasks" class="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
            <span class="min-w-0">
              <span class="block text-[13.5px] font-medium">{{ k.label }}</span>
              <span class="mt-0.5 block text-[12.5px] leading-relaxed text-ink-3">Shares {{ k.disclosure }}.</span>
            </span>
          </label>
        </div>
      </section>
    </div>

    <aside class="space-y-4 lg:sticky lg:top-6">
      <section class="card p-5" aria-labelledby="never-h">
        <h2 id="never-h" class="text-[15px] font-semibold">It can never</h2>
        <ul class="mt-2 space-y-1.5 text-[13px] text-ink-2">
          <li v-for="n in NEVER" :key="n" class="flex gap-2"><span aria-hidden="true" class="text-ink-3">–</span>{{ n }}</li>
        </ul>
        <p class="mt-3 text-[12.5px] leading-relaxed text-ink-3">These tools do not exist on the connector, whatever it is asked to do.</p>
      </section>
      <ErrorBanner :message="decision.error.value" />
      <p v-if="invalid" class="text-[12.5px] text-warn" role="status">{{ invalid }}</p>
      <div class="flex flex-wrap gap-2">
        <button type="submit" class="btn btn-primary" :disabled="decision.pending.value || Boolean(invalid)">Approve</button>
        <button type="button" class="btn" :disabled="decision.pending.value" @click="decide('deny')">Deny</button>
      </div>
      <p class="text-[12.5px] text-ink-3">Your decision is recorded in the authorization log.</p>
    </aside>
  </form>
</template>
