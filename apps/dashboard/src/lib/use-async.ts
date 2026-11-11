import { onMounted, onUnmounted, ref, shallowRef } from "vue";

/**
 * Load data with explicit loading / error / data states. `refreshMs` polls
 * while the page is visible so statuses stay live without a manual reload.
 */
export function useAsync<T>(loader: () => Promise<T>, opts: { refreshMs?: number } = {}) {
  const data = shallowRef<T | null>(null);
  const error = ref<string | null>(null);
  const loading = ref(true);
  let timer: ReturnType<typeof setInterval> | undefined;

  async function reload(silent = false) {
    if (!silent) loading.value = true;
    try {
      data.value = await loader();
      error.value = null;
    } catch (err) {
      error.value = (err as Error).message;
    } finally {
      loading.value = false;
    }
  }

  onMounted(() => {
    void reload();
    if (opts.refreshMs) {
      timer = setInterval(() => {
        if (document.visibilityState === "visible") void reload(true);
      }, opts.refreshMs);
    }
  });
  onUnmounted(() => clearInterval(timer));
  return { data, error, loading, reload };
}

/** Run a mutation with a pending flag and a user-readable error. */
export function useAction() {
  const pending = ref(false);
  const error = ref<string | null>(null);
  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    pending.value = true;
    error.value = null;
    try {
      return await fn();
    } catch (err) {
      error.value = (err as Error).message;
      return undefined;
    } finally {
      pending.value = false;
    }
  }
  return { pending, error, run };
}
