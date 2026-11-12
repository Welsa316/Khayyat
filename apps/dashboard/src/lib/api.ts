import { router } from "../router";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && path !== "/auth/login") {
    const redirect = router.currentRoute.value.fullPath;
    if (router.currentRoute.value.name !== "login") await router.push({ name: "login", query: { redirect } });
    throw new ApiError(401, "Sign in required.");
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const body = data as { error?: string; issues?: { path: string; message: string }[] } | null;
    // Validation errors carry the offending field; show it rather than a bare "Invalid request."
    const issue = body?.issues?.[0];
    const detail = issue ? ` ${issue.path ? `${issue.path}: ` : ""}${issue.message}` : "";
    throw new ApiError(res.status, `${body?.error ?? `Request failed (${res.status}).`}${detail}`);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};
