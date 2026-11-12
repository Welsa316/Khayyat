<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import {
  DECISION_TONE,
  POLICY_LABEL,
  POLICY_TONE,
  SCOPE_LABEL,
  STAGES,
  type AutonomyDto,
  type PolicyKind,
  type PolicyRow,
  type ScopeType,
  type Stage,
} from "../lib/autonomy";
import { dateTime, humanize, relative } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<AutonomyDto>("/autonomy"), { refreshMs: 60_000 });
const current = computed(() => data.value?.rolloutStage ?? "A");
const currentIndex = computed(() => STAGES.findIndex((s) => s.key === current.value));
const notice = ref<string | null>(null);

// ---- Rollout stage: every change goes through a confirmation dialog.
const stageAction = useAction();
const target = ref<Stage | null>(null);
const targetInfo = computed(() => STAGES.find((s) => s.key === target.value) ?? null);
const advancing = computed(() => target.value != null && STAGES.findIndex((s) => s.key === target.value) > currentIndex.value);
/** Every stage between the current one and the target must have its criteria met. */
const pathCriteria = computed(() => {
  if (!advancing.value || !data.value) return [];
  const to = STAGES.findIndex((s) => s.key === target.value);
  return STAGES.slice(currentIndex.value + 1, to + 1).map((s) => ({ stage: s, c: data.value!.criteria[s.key] }));
});

function askStage(stage: Stage) {
  stageAction.error.value = null;
  target.value = stage;
}
async function changeStage() {
  const stage = target.value;
  if (!stage) return;
  const ok = await stageAction.run(() => api.post(`/autonomy/rollout-stage`, { stage, confirm: true }));
  if (ok === undefined) return; // 409: the reason stays in the dialog
  notice.value = `Rollout stage is now ${stage}. The change is in the authorization log.`;
  target.value = null;
  await reload(true);
}

// ---- Submission policies
const policyAction = useAction();
const form = reactive({ open: false, editing: false, scopeType: "adapter" as ScopeType, scopeValue: "", policy: "review_required" as PolicyKind, note: "", confirmed: false });
const scopeName = computed(() => (form.scopeType === "default" ? "every source" : form.scopeValue.trim() || `this ${SCOPE_LABEL[form.scopeType].toLowerCase()}`));
const autoForDefault = computed(() => form.scopeType === "default" && form.policy === "auto_submit_permitted");
const formReady = computed(
  () => !autoForDefault.value && (form.scopeType === "default" || form.scopeValue.trim().length > 0) && (form.policy !== "auto_submit_permitted" || form.confirmed),
);

function newPolicy() {
  policyAction.error.value = null;
  Object.assign(form, { open: true, editing: false, scopeType: "adapter", scopeValue: "", policy: "review_required", note: "", confirmed: false });
}
function editPolicy(p: PolicyRow) {
  policyAction.error.value = null;
  Object.assign(form, { open: true, editing: true, scopeType: p.scopeType, scopeValue: p.scopeValue, policy: p.policy, note: p.note ?? "", confirmed: false });
}
async function savePolicy() {
  if (!formReady.value) return;
  const ok = await policyAction.run(() =>
    api.put(`/autonomy/policies`, {
      scopeType: form.scopeType,
      scopeValue: form.scopeType === "default" ? "" : form.scopeValue.trim(),
      policy: form.policy,
      note: form.note.trim() || null,
      confirm: form.policy === "auto_submit_permitted" && form.confirmed,
    }),
  );
  if (ok === undefined) return;
  notice.value = `Policy for ${scopeName.value} saved: ${POLICY_LABEL[form.policy].toLowerCase()}.`;
  form.open = false;
  await reload(true);
}

const sortedLog = computed(() => [...(data.value?.authorizations ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id));
function logDetail(d: Record<string, unknown> | null): string {
  if (!d) return "";
  if (typeof d.from === "string" && typeof d.to === "string") return `Stage ${d.from} → ${d.to}`;
  const parts: string[] = [];
  if (typeof d.policy === "string") parts.push(POLICY_LABEL[d.policy as PolicyKind] ?? humanize(d.policy));
  if (typeof d.note === "string" && d.note) parts.push(d.note);
  return parts.join(" · ");
}
</script>

<template>
  <PageHeader title="Autonomy" subtitle="What the agency may do on its own, and the record of every permission you have given or taken back. Nothing here changes without your confirmation." />
  <ErrorBanner :message="error" @retry="reload()" />
  <p v-if="notice" class="mb-4 rounded-[10px] bg-ok-soft px-4 py-3 text-[13px] text-ok" role="status">{{ notice }}</p>
  <SkeletonRows v-if="loading && !data" :rows="6" />

  <div v-else-if="data" class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px]">
    <div class="min-w-0 space-y-6">
      <!-- Rollout stage -->
      <section class="card p-5" aria-labelledby="stage-h">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="stage-h" class="text-[15px] font-semibold">Rollout stage</h2>
          <p class="text-[12.5px] text-ink-3">Follow-ups: {{ humanize(data.followUpMode).toLowerCase() }}</p>
        </div>
        <ol class="mt-4 grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
          <li
            v-for="(s, i) in STAGES"
            :key="s.key"
            class="flex flex-col rounded-lg border p-4"
            :class="s.key === current ? 'border-accent bg-accent-soft' : 'border-line'"
            :aria-current="s.key === current ? 'step' : undefined"
          >
            <div class="flex items-center justify-between gap-2">
              <p class="text-[14px] font-semibold"><span class="num">{{ s.key }}</span> · {{ s.name }}</p>
              <UiPill v-if="s.key === current" tone="accent">current</UiPill>
              <UiPill v-else-if="i < currentIndex" tone="neutral">passed</UiPill>
              <UiPill v-else-if="data.criteria[s.key]" :tone="data.criteria[s.key]!.met ? 'ok' : 'warn'">{{ data.criteria[s.key]!.met ? "criteria met" : "criteria not met" }}</UiPill>
            </div>
            <p class="mt-1.5 text-[13px] leading-relaxed text-ink-2">{{ s.summary }}</p>
            <p v-if="data.criteria[s.key]" class="mt-2 text-[12px] leading-relaxed text-ink-3 tabular-nums">{{ data.criteria[s.key]!.evidence }}</p>
            <p v-else class="mt-2 text-[12px] text-ink-3">Starting stage. No criteria.</p>
            <div v-if="s.key !== current" class="mt-auto pt-3">
              <button class="btn h-7 px-2.5 text-[12.5px]" type="button" @click="askStage(s.key)">{{ i > currentIndex ? `Advance to ${s.key}` : `Step back to ${s.key}` }}</button>
            </div>
          </li>
        </ol>
      </section>

      <!-- Submission policies -->
      <section class="card p-5" aria-labelledby="pol-h">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="pol-h" class="text-[15px] font-semibold">Submission policies</h2>
            <p class="mt-0.5 text-[12.5px] text-ink-3">The most specific rule wins: employer, then source, then the default.</p>
          </div>
          <button v-if="!form.open" class="btn" type="button" @click="newPolicy">Add policy</button>
        </div>

        <ul class="mt-4 divide-y divide-line">
          <li v-for="p in data.policies" :key="p.id" class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0">
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-center gap-2 text-[13.5px]">
                <span class="label">{{ SCOPE_LABEL[p.scopeType] }}</span>
                <span class="font-medium break-all">{{ p.scopeType === "default" ? "All sources" : p.scopeValue }}</span>
                <UiPill :tone="POLICY_TONE[p.policy]">{{ POLICY_LABEL[p.policy] }}</UiPill>
              </p>
              <p v-if="p.note" class="mt-1 text-[12.5px] leading-relaxed text-ink-2">{{ p.note }}</p>
              <p v-if="p.authorizedAt" class="mt-0.5 text-[12px] text-ink-3">Authorized by {{ p.authorizedBy }} · {{ dateTime(p.authorizedAt) }}</p>
            </div>
            <button class="btn btn-quiet h-7 px-2 text-[12.5px]" type="button" :aria-label="`Edit policy for ${p.scopeType === 'default' ? 'all sources' : p.scopeValue}`" @click="editPolicy(p)">Edit</button>
          </li>
        </ul>

        <form v-if="form.open" class="mt-4 space-y-3 rounded-lg border border-line bg-surface-2/50 p-4" @submit.prevent="savePolicy">
          <h3 class="text-[13.5px] font-semibold">{{ form.editing ? "Change policy" : "New policy" }}</h3>
          <div class="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
            <label class="block"><span class="label">Applies to</span>
              <select v-model="form.scopeType" class="field mt-1 w-full" :disabled="form.editing">
                <option value="default">Default</option>
                <option value="adapter">Source</option>
                <option value="employer">Employer</option>
              </select>
            </label>
            <label v-if="form.scopeType !== 'default'" class="block"><span class="label">{{ form.scopeType === "adapter" ? "Source (job board)" : "Employer name" }}</span>
              <input v-model="form.scopeValue" class="field mt-1 w-full" type="text" maxlength="200" :readonly="form.editing" :placeholder="form.scopeType === 'adapter' ? 'greenhouse' : 'Employer as it appears in the pipeline'" />
            </label>
          </div>
          <fieldset>
            <legend class="label">Policy</legend>
            <div class="mt-1.5 space-y-1.5">
              <label v-for="k in (['review_required', 'manual_only', 'auto_submit_permitted'] as const)" :key="k" class="flex items-start gap-2 text-[13px]">
                <input v-model="form.policy" type="radio" :value="k" class="mt-0.5 h-4 w-4 accent-[var(--accent)]" :disabled="k === 'auto_submit_permitted' && form.scopeType === 'default'" />
                <span :class="k === 'auto_submit_permitted' && form.scopeType === 'default' ? 'text-ink-3' : 'text-ink'">
                  {{ POLICY_LABEL[k] }}
                  <span v-if="k === 'auto_submit_permitted' && form.scopeType === 'default'" class="block text-[12px]">Only for a named source or employer, never as the default.</span>
                </span>
              </label>
            </div>
          </fieldset>
          <div v-if="form.policy === 'auto_submit_permitted' && !autoForDefault" class="rounded-lg border border-warn/30 bg-warn-soft p-3 text-[12.5px] leading-relaxed text-warn">
            <p>This permits the agency to submit applications for <strong>{{ scopeName }}</strong> without asking you first, at rollout stage C or D. It applies only to applications whose every answer is verified and that carry no sensitive or drafted answers.</p>
            <label class="mt-2 flex items-start gap-2 font-medium">
              <input v-model="form.confirmed" type="checkbox" class="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
              <span>I permit unattended submission for {{ scopeName }}.</span>
            </label>
          </div>
          <label class="block"><span class="label">Note</span>
            <input v-model="form.note" class="field mt-1 w-full" type="text" maxlength="500" placeholder="Why this rule exists" />
          </label>
          <ErrorBanner :message="policyAction.error.value" />
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-primary" type="submit" :disabled="!formReady || policyAction.pending.value">{{ policyAction.pending.value ? "Saving" : "Save policy" }}</button>
            <button class="btn btn-quiet" type="button" @click="form.open = false">Cancel</button>
          </div>
        </form>
      </section>

      <!-- Authorization log -->
      <section class="card p-5" aria-labelledby="log-h">
        <h2 id="log-h" class="text-[15px] font-semibold">Authorization log</h2>
        <p class="mt-0.5 text-[12.5px] text-ink-3">Append-only. Newest first; the latest 100 entries.</p>
        <EmptyState v-if="!sortedLog.length" class="mt-4" title="No authorizations yet" body="Stage changes, policy changes and per-application approvals are recorded here." />
        <template v-else>
          <div class="mt-3 hidden md:block"><table class="table">
            <thead><tr><th>When</th><th>Action</th><th>Scope</th><th>Decision</th><th>Detail</th></tr></thead>
            <tbody>
              <tr v-for="a in sortedLog" :key="a.id">
                <td class="whitespace-nowrap">{{ dateTime(a.createdAt) }}</td>
                <td>{{ humanize(a.action) }}</td>
                <td class="num text-[12px] break-all text-ink-2">
                  <RouterLink v-if="a.applicationId" :to="`/applications/${a.applicationId}`" class="text-accent hover:underline">application {{ a.applicationId.slice(0, 8) }}</RouterLink>
                  <span v-else>{{ a.scope }}</span>
                </td>
                <td><UiPill :tone="DECISION_TONE[a.decision] ?? 'neutral'">{{ a.decision }}</UiPill></td>
                <td class="text-[12.5px] text-ink-2">{{ logDetail(a.details) }}<span class="text-ink-3"> · by {{ a.grantedBy }}</span></td>
              </tr>
            </tbody>
          </table></div>
          <ul class="mt-3 divide-y divide-line md:hidden">
            <li v-for="a in sortedLog" :key="a.id" class="py-2.5 text-[13px] first:pt-0">
              <div class="flex flex-wrap items-center gap-2">
                <UiPill :tone="DECISION_TONE[a.decision] ?? 'neutral'">{{ a.decision }}</UiPill>
                <span class="font-medium">{{ humanize(a.action) }}</span>
              </div>
              <p class="num mt-1 text-[12px] break-all text-ink-2">{{ a.scope }}</p>
              <p v-if="logDetail(a.details)" class="mt-0.5 text-[12.5px] text-ink-2">{{ logDetail(a.details) }}</p>
              <p class="mt-0.5 text-[12px] text-ink-3">{{ dateTime(a.createdAt) }} · by {{ a.grantedBy }}</p>
            </li>
          </ul>
        </template>
      </section>
    </div>

    <aside class="min-w-0 space-y-6">
      <section class="card p-5" aria-labelledby="mail-h">
        <div class="flex items-center justify-between gap-2">
          <h2 id="mail-h" class="text-[15px] font-semibold">Recruiting email</h2>
          <UiPill :tone="data.email?.connected ? 'ok' : 'warn'">{{ data.email?.connected ? "connected" : "not connected" }}</UiPill>
        </div>
        <template v-if="data.email?.connected">
          <dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[12.5px]">
            <dt class="text-ink-3">Last checked</dt><dd>{{ relative(data.email.lastSyncedAt) }}</dd>
            <dt class="text-ink-3">Messages read</dt><dd class="num">{{ data.email.messagesSeen }}</dd>
          </dl>
          <p v-if="data.email.note" class="mt-2 text-[12.5px] leading-relaxed text-ink-2">{{ data.email.note }}</p>
        </template>
        <p v-else class="mt-2 text-[13px] leading-relaxed text-ink-2">
          The agency cannot read replies or confirmation emails yet. On the Mac, run <code class="num rounded bg-surface-2 px-1">npm run gmail:connect</code> with your own Google OAuth client.
        </p>
        <p v-if="data.email?.lastError" class="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] leading-relaxed text-danger">Last error: {{ data.email.lastError }}</p>
      </section>

      <section class="card p-5" aria-labelledby="lvl-h">
        <h2 id="lvl-h" class="text-[15px] font-semibold">Autonomy levels</h2>
        <p class="mt-0.5 text-[12.5px] text-ink-3">Reference. Every action the agency takes sits at one of these levels.</p>
        <ol class="mt-3 space-y-2.5">
          <li v-for="l in data.levels" :key="l.level" class="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 text-[13px]">
            <span class="num text-ink-3">{{ l.level }}</span>
            <div class="min-w-0">
              <p class="font-medium">{{ l.name }}</p>
              <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-2">{{ l.allowed }}</p>
            </div>
          </li>
        </ol>
      </section>
    </aside>
  </div>

  <ConfirmDialog
    :open="target !== null"
    :title="advancing ? `Advance to stage ${target}?` : `Step back to stage ${target}?`"
    :confirm-label="advancing ? `Advance to ${target}` : `Step back to ${target}`"
    :pending="stageAction.pending.value"
    :error="stageAction.error.value"
    @confirm="changeStage"
    @cancel="target = null"
  >
    <p v-if="targetInfo"><strong class="text-ink">{{ targetInfo.key }} · {{ targetInfo.name }}.</strong> {{ targetInfo.summary }}</p>
    <ul v-if="advancing" class="space-y-1.5">
      <li v-for="p in pathCriteria" :key="p.stage.key" class="rounded-lg bg-surface-2 px-3 py-2 text-[12.5px]">
        <p><span class="font-medium text-ink">Stage {{ p.stage.key }}: </span><span :class="p.c?.met ? 'text-ok' : 'text-warn'">{{ p.c?.met ? "criteria met." : "criteria not met." }}</span></p>
        <p class="mt-0.5 tabular-nums">{{ p.c?.evidence }}</p>
      </li>
    </ul>
    <p v-else>Stepping back always takes effect. From then on the agency starts only the submissions this stage allows; one already in progress is not recalled.</p>
    <p class="text-[12.5px] text-ink-3">The change is recorded in the authorization log.</p>
  </ConfirmDialog>
</template>
