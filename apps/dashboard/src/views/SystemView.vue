<script setup lang="ts">
import type { ExecutorDto, ExecutorsDto, SystemDto } from "@ra/shared/api-types";
import { computed, ref } from "vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, relative } from "../lib/format";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<SystemDto>("/system"), { refreshMs: 15_000 });

// External agents connected over MCP (the Mac worker is listed above).
const executors = useAsync(() => api.get<ExecutorsDto>("/executors"), { refreshMs: 60_000 });
const external = computed(() => (executors.data.value?.items ?? []).filter((e) => e.executorType === "mcp_client"));
const kindLabel = (k: string) => executors.data.value?.kinds.find((x) => x.kind === k)?.label ?? k.replace(/_/g, " ");
const PROVIDERS: Record<string, string> = { anthropic: "Claude", openai: "ChatGPT", other: "Other" };

const copied = ref(false);
async function copyUrl(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {
    copied.value = false;
  }
}

const revoking = ref<ExecutorDto | null>(null);
const revokeAction = useAction();
async function revoke() {
  const target = revoking.value;
  if (!target) return;
  const ok = await revokeAction.run(() => api.post(`/executors/${target.id}/revoke`));
  if (ok !== undefined) {
    revoking.value = null;
    await executors.reload(true);
  }
}
</script>

<template>
  <PageHeader title="System" subtitle="Health of the Railway API, the database, the Mac worker and the queue." />
  <ErrorBanner :message="error" @retry="reload()" />
  <SkeletonRows v-if="loading && !data" :rows="6" />
  <template v-else-if="data">
    <div class="grid gap-6 lg:grid-cols-2">
      <section class="card p-5" aria-labelledby="w-h">
        <h2 id="w-h" class="text-[15px] font-semibold">Mac workers</h2>
        <p v-if="!data.workers.length" class="mt-3 text-[13px] text-ink-2">No worker registered. On the Mac: <code class="num rounded bg-surface-2 px-1">WORKER_API_URL=… npm run worker:register</code>, then <code class="num rounded bg-surface-2 px-1">npm run worker:install</code>.</p>
        <ul class="mt-3 space-y-3">
          <li v-for="w in data.workers" :key="w.id" class="rounded-lg border border-line p-3 text-[13px]">
            <div class="flex items-center justify-between gap-2">
              <p class="font-medium">{{ w.name }} <span class="font-normal text-ink-3">· {{ w.hostname ?? "unknown host" }}</span></p>
              <UiPill :tone="w.online ? 'ok' : 'danger'">{{ w.online ? "online" : "offline" }}</UiPill>
            </div>
            <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12.5px]">
              <dt class="text-ink-3">Heartbeat</dt><dd>{{ relative(w.lastHeartbeatAt) }}</dd>
              <dt class="text-ink-3">Claude CLI</dt><dd>{{ w.claudeCliVersion ?? "not found" }}</dd>
              <dt class="text-ink-3">Claude auth</dt>
              <dd><UiPill :tone="!w.claudeAuthMethod || w.claudeAuthMethod === 'none' ? 'danger' : 'ok'">{{ !w.claudeAuthMethod || w.claudeAuthMethod === "none" ? "not signed in — discovery only" : w.claudeAuthMethod }}</UiPill></dd>
              <dt class="text-ink-3">Load</dt><dd class="num">{{ w.activeTaskCount }} / {{ w.maxConcurrency }}</dd>
              <dt class="text-ink-3">Process start</dt><dd>{{ dateTime(w.startedAt) }}</dd>
              <template v-if="w.health">
                <dt class="text-ink-3">Tools</dt>
                <dd class="flex flex-wrap gap-1.5">
                  <UiPill :tone="w.health.chrome ? 'ok' : 'danger'">Chrome {{ w.health.chrome ? "found" : "missing" }}</UiPill>
                  <UiPill :tone="w.health.poppler ? 'ok' : 'danger'">PDF tools {{ w.health.poppler ? "found" : "missing" }}</UiPill>
                  <UiPill :tone="w.health.gmailConnected ? 'ok' : 'neutral'">Gmail {{ w.health.gmailConnected ? "connected" : "not connected" }}</UiPill>
                </dd>
                <dt class="text-ink-3">Working on</dt><dd>{{ w.health.currentTasks.length ? w.health.currentTasks.join(", ").replace(/_/g, " ") : "nothing" }}</dd>
                <dt class="text-ink-3">Last sleep</dt><dd>{{ w.lastSleepDetectedAt ? relative(w.lastSleepDetectedAt) : "none detected" }}</dd>
                <template v-if="w.health.lastError"><dt class="text-ink-3">Last error</dt><dd class="break-words text-danger">{{ w.health.lastError }}</dd></template>
              </template>
            </dl>
          </li>
        </ul>
      </section>

      <section class="card p-5" aria-labelledby="q-h">
        <h2 id="q-h" class="text-[15px] font-semibold">Queue and database</h2>
        <dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
          <dt class="text-ink-3">Queued</dt><dd class="num">{{ data.queue.queued ?? 0 }}</dd>
          <dt class="text-ink-3">Running</dt><dd class="num">{{ data.queue.leased ?? 0 }}</dd>
          <dt class="text-ink-3">Paused</dt><dd class="num">{{ data.queue.deferred ?? 0 }}</dd>
          <dt class="text-ink-3">Failed (24 h)</dt><dd class="num" :class="data.queue.failed_24h ? 'text-danger' : ''">{{ data.queue.failed_24h ?? 0 }}</dd>
          <dt class="text-ink-3">Candidate file</dt><dd><UiPill :tone="data.candidateImported ? 'ok' : 'danger'">{{ data.candidateImported ? "imported" : "missing" }}</UiPill></dd>
          <dt class="text-ink-3">Migrations</dt><dd class="num text-[12px]">{{ data.database.migrations.join(", ") }}</dd>
          <dt class="text-ink-3">API</dt><dd class="num text-[12px]">v{{ data.version }} · {{ data.timezone }} · {{ dateTime(data.serverTime) }}</dd>
        </dl>
        <div v-if="data.usageBlocks.length" class="mt-4 space-y-2">
          <p class="label">Active pauses</p>
          <p v-for="b in data.usageBlocks" :key="b.scope + b.blockedUntil" class="rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] text-warn">{{ b.scope }} until {{ dateTime(b.blockedUntil) }} — {{ b.message }}</p>
        </div>
      </section>
    </div>

    <section class="card mt-6 p-5" aria-labelledby="agents-h">
      <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div class="min-w-0">
          <h2 id="agents-h" class="text-[15px] font-semibold">Remote agents</h2>
          <p class="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">Claude or ChatGPT connectors that can run the reasoning tasks you approved for them. Their results pass the same checks as the Mac worker's.</p>
        </div>
        <UiPill v-if="executors.data.value" :tone="executors.data.value.mcpEnabled ? 'ok' : 'neutral'">{{ executors.data.value.mcpEnabled ? "accepting connections" : "switched off" }}</UiPill>
      </div>
      <ErrorBanner :message="executors.error.value" class="mt-3" @retry="executors.reload()" />
      <template v-if="executors.data.value">
        <div v-if="executors.data.value.mcpUrl" class="mt-4">
          <p class="label">Connector URL</p>
          <div class="mt-1.5 flex flex-wrap items-center gap-2">
            <code class="num min-w-0 break-all rounded-lg bg-surface-2 px-3 py-2 text-[12.5px]">{{ executors.data.value.mcpUrl }}</code>
            <button type="button" class="btn" @click="copyUrl(executors.data.value.mcpUrl)">{{ copied ? "Copied" : "Copy" }}</button>
          </div>
          <p class="mt-2 text-[12.5px] leading-relaxed text-ink-3">
            Add it as a custom connector in Claude or ChatGPT. You approve each connection here and choose which tasks it may run.
            <template v-if="!executors.data.value.mcpEnabled"> Switch on <RouterLink to="/settings" class="font-medium text-accent hover:underline">Accept remote agents</RouterLink> first.</template>
          </p>
        </div>
        <p v-else class="mt-4 text-[13px] text-ink-2">Set <code class="num rounded bg-surface-2 px-1">PUBLIC_URL</code> on the Railway API service to its public https address to serve the connector endpoint.</p>

        <p v-if="!external.length" class="mt-4 text-[13px] text-ink-2">No remote agent has been connected.</p>
        <ul v-else class="mt-4 space-y-3">
          <li v-for="e in external" :key="e.id" class="rounded-lg border border-line p-3 text-[13px]" :class="e.revokedAt ? 'opacity-70' : ''">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="min-w-0 break-words font-medium">{{ e.name }} <span class="font-normal text-ink-3">· {{ PROVIDERS[e.provider ?? ""] ?? "Unknown provider" }}</span></p>
              <div class="flex items-center gap-2">
                <UiPill :tone="e.revokedAt ? 'neutral' : 'ok'">{{ e.revokedAt ? "revoked" : "approved" }}</UiPill>
                <button v-if="!e.revokedAt" type="button" class="btn" @click="revoking = e">Revoke</button>
              </div>
            </div>
            <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12.5px]">
              <dt class="text-ink-3">May run</dt><dd>{{ e.allowedKinds?.length ? e.allowedKinds.map(kindLabel).join(", ") : "nothing" }}</dd>
              <dt class="text-ink-3">Last seen</dt><dd>{{ e.lastSeenAt ? relative(e.lastSeenAt) : "never" }}</dd>
              <dt class="text-ink-3">Runs, 7d</dt><dd class="num">{{ e.succeeded7d }} succeeded of {{ e.runs7d }}</dd>
              <template v-if="e.revokedAt"><dt class="text-ink-3">Revoked</dt><dd>{{ dateTime(e.revokedAt) }}</dd></template>
            </dl>
          </li>
        </ul>
      </template>
    </section>

    <section class="card mt-6 overflow-x-auto" aria-labelledby="a-h">
      <h2 id="a-h" class="px-4 pt-4 text-[15px] font-semibold">Audit log</h2>
      <table class="table mt-2">
        <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th></tr></thead>
        <tbody>
          <tr v-for="(a, i) in data.recentAudit" :key="i">
            <td class="whitespace-nowrap">{{ dateTime(a.at) }}</td>
            <td class="text-ink-2">{{ a.actorType }}</td>
            <td class="num text-[12.5px]">{{ a.action }}</td>
            <td class="num text-[12px] text-ink-3">{{ a.entityType ? `${a.entityType} ${a.entityId?.slice(0, 8) ?? ""}` : "—" }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </template>

  <ConfirmDialog
    :open="revoking !== null"
    :title="`Revoke ${revoking?.name ?? 'this agent'}?`"
    confirm-label="Revoke access"
    tone="danger"
    :pending="revokeAction.pending.value"
    :error="revokeAction.error.value"
    @confirm="revoke"
    @cancel="revoking = null"
  >
    <p>Its tokens stop working immediately. A task it is holding returns to the queue when the lease runs out, so nothing is lost.</p>
    <p class="text-[12.5px] text-ink-3">To use it again, reconnect it from Claude or ChatGPT and approve it here. The change is recorded in the authorization log.</p>
  </ConfirmDialog>
</template>
