<script setup lang="ts">
import type { SystemDto } from "@ra/shared/api-types";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import UiPill from "../components/UiPill.vue";
import { api } from "../lib/api";
import { dateTime, relative } from "../lib/format";
import { useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<SystemDto>("/system"), { refreshMs: 15_000 });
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
</template>
