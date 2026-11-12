import type { ClaimedTask, ExecutionReport, FailRequest, HeartbeatRequest, TaskKind } from "@ra/shared";
import { claimedTaskSchema } from "@ra/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Thin HTTPS client for the Railway API. Transient failures retry with backoff. */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown, attempts = 4): Promise<{ status: number; data: T | null }> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
        if (res.status === 204) return { status: 204, data: null };
        const text = await res.text();
        const data = text ? (JSON.parse(text) as T) : null;
        if (res.status >= 500 || res.status === 429) throw new ApiError(res.status, `${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
        if (!res.ok) {
          const message = (data as { error?: string } | null)?.error ?? text.slice(0, 300);
          throw Object.assign(new ApiError(res.status, `${method} ${path} → ${res.status}: ${message}`), { permanent: true });
        }
        return { status: res.status, data };
      } catch (err) {
        lastError = err;
        if ((err as { permanent?: boolean }).permanent) throw err;
        if (attempt < attempts) await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 15_000)));
      }
    }
    throw lastError;
  }

  async heartbeat(body: HeartbeatRequest): Promise<{ leaseSeconds: number }> {
    return (await this.request<{ leaseSeconds: number }>("POST", "/api/worker/heartbeat", body)).data!;
  }

  async recover(): Promise<number> {
    return (await this.request<{ recovered: number }>("POST", "/api/worker/recover", {})).data!.recovered;
  }

  async claim(kinds: TaskKind[]): Promise<ClaimedTask | null> {
    const { data } = await this.request<unknown>("POST", "/api/worker/claim", { kinds }, 2);
    return data ? claimedTaskSchema.parse(data) : null;
  }

  async extend(taskId: string, leaseToken: string): Promise<void> {
    await this.request("POST", `/api/worker/tasks/${taskId}/extend`, { leaseToken }, 2);
  }

  async complete(taskId: string, leaseToken: string, execution: ExecutionReport, output: unknown): Promise<void> {
    await this.request("POST", `/api/worker/tasks/${taskId}/complete`, { leaseToken, execution, output });
  }

  async fail(taskId: string, body: Omit<FailRequest, never>): Promise<void> {
    await this.request("POST", `/api/worker/tasks/${taskId}/fail`, body);
  }

  async release(taskId: string, leaseToken: string): Promise<void> {
    await this.request("POST", `/api/worker/tasks/${taskId}/release`, { leaseToken }, 2);
  }

  /** A QA-passed PDF for the browser lane (only while this worker leases that application's browser task). */
  async documentPdf(documentId: string): Promise<Buffer> {
    const res = await fetch(`${this.baseUrl}/api/worker/documents/${documentId}/pdf`, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new ApiError(res.status, `document ${documentId}: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async pendingNotifications(): Promise<{ id: string; priority: string; title: string; body: string }[]> {
    return (await this.request<{ items: { id: string; priority: string; title: string; body: string }[] }>("GET", "/api/worker/notifications", undefined, 1)).data?.items ?? [];
  }

  async notificationDelivered(id: string): Promise<void> {
    await this.request("POST", `/api/worker/notifications/${id}/delivered`, {}, 1);
  }

  async log(event: string, detail = ""): Promise<void> {
    await this.request("POST", "/api/worker/log", { event, detail }, 2).catch(() => undefined);
  }
}
