<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api } from "../lib/api";
import { setAuthenticated } from "../router";

const password = ref("");
const error = ref<string | null>(null);
const pending = ref(false);
const route = useRoute();
const router = useRouter();

async function submit() {
  pending.value = true;
  error.value = null;
  try {
    await api.post("/auth/login", { password: password.value });
    setAuthenticated(true);
    const redirect = typeof route.query.redirect === "string" && route.query.redirect.startsWith("/") ? route.query.redirect : "/";
    await router.replace(redirect);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <div class="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <section class="hidden flex-col justify-between bg-frame p-12 text-frame-ink lg:flex">
      <p class="text-[15px] font-semibold">Agency</p>
      <div class="max-w-[30ch]">
        <p class="text-[34px] leading-[1.08] font-semibold tracking-[-0.03em]">Every morning, only the roles worth your time.</p>
        <p class="mt-4 text-[14px] leading-relaxed text-frame-ink-2">Discovery, screening against your verified record, and a daily report. Nothing is ever submitted for you.</p>
      </div>
      <p class="text-[12px] text-frame-ink-2">Private dashboard · single user</p>
    </section>
    <section class="flex items-center justify-center px-6 py-16">
      <form class="w-full max-w-[340px]" @submit.prevent="submit">
        <p class="text-[15px] font-semibold lg:hidden">Agency</p>
        <h1 class="mt-6 text-[22px] font-semibold tracking-[-0.02em] lg:mt-0">Sign in</h1>
        <p class="mt-1 text-[13px] text-ink-3">The dashboard password is stored in your Mac's Keychain as “recruitment-agency-dashboard”.</p>
        <label class="label mt-7 block" for="password">Password</label>
        <input id="password" v-model="password" class="field mt-1.5 w-full" type="password" autocomplete="current-password" required autofocus />
        <p v-if="error" role="alert" class="mt-3 text-[13px] text-danger">{{ error }}</p>
        <button class="btn btn-primary mt-5 w-full justify-center" type="submit" :disabled="pending || !password">
          {{ pending ? "Signing in…" : "Sign in" }}
        </button>
      </form>
    </section>
  </div>
</template>
