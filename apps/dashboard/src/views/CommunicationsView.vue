<script setup lang="ts">
import type { CommunicationDto } from "@ra/shared/api-types";
import { computed, reactive, ref } from "vue";
import { useRoute } from "vue-router";
import CommunicationItem from "../components/CommunicationItem.vue";
import EmptyState from "../components/EmptyState.vue";
import ErrorBanner from "../components/ErrorBanner.vue";
import PageHeader from "../components/PageHeader.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import { api } from "../lib/api";
import { useAction, useAsync } from "../lib/use-async";

const { data, error, loading, reload } = useAsync(() => api.get<{ items: CommunicationDto[] }>("/communications"), { refreshMs: 20_000 });
const action = useAction();
const importAction = useAction();

// ?view=drafts deep-links from follow-ups to the drafts list.
const route = useRoute();
const view = ref<"inbox" | "drafts" | "archived">(route.query.view === "drafts" || route.query.view === "archived" ? route.query.view : "inbox");
const VIEWS = [
  { value: "inbox", label: "Messages" },
  { value: "drafts", label: "Drafts" },
  { value: "archived", label: "Archived" },
] as const;
const items = computed(() =>
  (data.value?.items ?? []).filter((c) => (view.value === "drafts" ? c.status === "draft" : view.value === "archived" ? c.status === "archived" : c.status !== "draft" && c.status !== "archived")),
);
const draftCount = computed(() => (data.value?.items ?? []).filter((c) => c.status === "draft").length);

async function saveBody(c: CommunicationDto, body: string) {
  const ok = await action.run(() => api.patch(`/communications/${c.id}`, { body }));
  if (ok !== undefined) await reload(true);
}
async function archive(c: CommunicationDto) {
  const ok = await action.run(() => api.patch(`/communications/${c.id}`, { status: "archived" }));
  if (ok !== undefined) await reload(true);
}

const form = reactive({ from: "", subject: "", body: "" });
const imported = ref(false);
async function importMessage() {
  imported.value = false;
  const ok = await importAction.run(() => api.post("/communications/import", { from: form.from.trim() || null, subject: form.subject.trim() || null, body: form.body }));
  if (ok !== undefined) {
    Object.assign(form, { from: "", subject: "", body: "" });
    imported.value = true;
    view.value = "inbox";
    await reload(true);
  }
}
</script>

<template>
  <PageHeader title="Communications" subtitle="Employer emails you paste in are classified and matched to an application. Agents only draft replies; nothing here sends email." />
  <ErrorBanner :message="error ?? action.error.value" @retry="reload()" />

  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px]">
    <div class="order-2 min-w-0 lg:order-1">
      <div class="mb-4 flex rounded-lg border border-line bg-surface p-0.5 sm:inline-flex" role="tablist" aria-label="Messages">
        <button v-for="v in VIEWS" :key="v.value" type="button" role="tab" :aria-selected="view === v.value" class="flex-1 rounded-md px-3 py-1.5 text-[13px] sm:flex-none" :class="view === v.value ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'" @click="view = v.value">
          {{ v.label }}<span v-if="v.value === 'drafts' && draftCount" class="num ml-1">{{ draftCount }}</span>
        </button>
      </div>
      <SkeletonRows v-if="loading && !data" :rows="4" />
      <EmptyState
        v-else-if="!items.length"
        :title="view === 'drafts' ? 'No drafts' : view === 'archived' ? 'Nothing archived' : 'No messages yet'"
        :body="view === 'inbox' ? 'Paste an employer email with the form. It is classified within a minute and linked to the matching application.' : undefined"
      />
      <ul v-else class="space-y-3">
        <CommunicationItem v-for="c in items" :key="c.id" :item="c" :busy="action.pending.value" @save="saveBody(c, $event)" @archive="archive(c)" />
      </ul>
    </div>

    <aside class="order-1 min-w-0 lg:order-2">
      <form class="card space-y-3 p-5 lg:sticky lg:top-6" aria-labelledby="import-h" @submit.prevent="importMessage">
        <h2 id="import-h" class="text-[15px] font-semibold">Import an email</h2>
        <label class="block"><span class="label">From</span><input v-model="form.from" class="field mt-1 w-full" type="text" maxlength="300" autocomplete="off" /></label>
        <label class="block"><span class="label">Subject</span><input v-model="form.subject" class="field mt-1 w-full" type="text" maxlength="500" /></label>
        <label class="block"><span class="label">Message</span><textarea v-model="form.body" class="field mt-1 w-full" rows="7" maxlength="50000" required /></label>
        <ErrorBanner :message="importAction.error.value" />
        <p v-if="imported" class="text-[12.5px] text-ok" role="status">Imported. Classification runs on the Mac worker.</p>
        <button class="btn btn-primary w-full justify-center" type="submit" :disabled="!form.body.trim() || importAction.pending.value">{{ importAction.pending.value ? "Importing" : "Import" }}</button>
      </form>
    </aside>
  </div>
</template>
