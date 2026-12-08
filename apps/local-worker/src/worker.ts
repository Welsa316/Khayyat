import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import type { ClaudeRuntimeOptions } from "@ra/agent-runtime";
import { TASK_KINDS, type ClaimedTask, type TaskKind } from "@ra/shared";
import { ApiClient, ApiError } from "./api-client.js";
import { probeClaude, type ClaudeStatus, type WorkerConfig } from "./config.js";
import { CHROME_BIN } from "./chrome/cdp.js";
import { loadGmailCredentials } from "./email/gmail.js";
import { deterministicExecution, runTask } from "./handlers.js";

const ALL_KINDS: readonly TaskKind[] = TASK_KINDS;
/** Kinds that need no Claude call and keep running while Claude is signed out. */
const DETERMINISTIC_KINDS: TaskKind[] = ["discovery_fetch", "browser_preparation", "browser_submission", "email_sync"];
const BROWSER_KINDS: TaskKind[] = ["browser_preparation", "browser_submission"];
const NOTIFY_MS = 60_000;
const HEARTBEAT_MS = 30_000;
const CLAUDE_REPROBE_MS = 10 * 60_000;
const IDLE_POLL_MS = 15_000;

export function log(msg: string, err?: unknown): void {
  const line = `${new Date().toISOString()} [worker] ${msg}`;
  if (err) console.error(line, err instanceof Error ? err.message : err);
  else console.log(line);
}

interface RunningTask {
  task: ClaimedTask;
  abort: AbortController;
  released: boolean;
  done: Promise<void>;
}


export class Worker {
  private readonly api: ApiClient;
  private readonly running = new Map<string, RunningTask>();
  private stopping = false;
  private leaseSeconds = 180;
  private claude: ClaudeStatus = { version: null, loggedIn: false, authMethod: null };
  private readonly startedAt = new Date().toISOString();
  private timers: NodeJS.Timeout[] = [];
  private wake: (() => void) | null = null;

  constructor(private readonly config: WorkerConfig) {
    this.api = new ApiClient(config.apiUrl, config.token);
  }

  private get runtime(): ClaudeRuntimeOptions {
    return { claudeBin: this.config.claudeBin, oauthToken: this.config.claudeOauthToken, allowedAuthSources: this.config.allowedAuthSources };
  }

  /**
   * Agent work is only claimed when Claude can authenticate; deterministic work
   * always can. One browser window is prepared at a time.
   */
  private kinds(): TaskKind[] {
    const base = this.claude.loggedIn ? [...ALL_KINDS] : DETERMINISTIC_KINDS;
    // One browser task at a time: two agents must never share tabs or a session.
    const browserBusy = [...this.running.values()].some((r) => BROWSER_KINDS.includes(r.task.kind));
    return base.filter((k) => !(browserBusy && BROWSER_KINDS.includes(k)));
  }

  private async refreshClaude(): Promise<void> {
    const before = this.claude.loggedIn;
    this.claude = await probeClaude(this.config.claudeBin, this.config.claudeOauthToken);
    if (!this.claude.loggedIn) {
      log(`Claude CLI ${this.claude.version ?? "(not found)"} is not authenticated — only deterministic discovery will run`);
      await this.api.log("claude_auth_missing", `cli=${this.claude.version ?? "missing"} bin=${this.config.claudeBin}`);
    } else if (!before) {
      log(`Claude CLI ${this.claude.version} authenticated via ${this.claude.authMethod}`);
      await this.api.log("claude_auth_ok", `${this.claude.version} via ${this.claude.authMethod}`);
    }
  }

  private lastBeat = Date.now();
  private sleepDetectedAt: string | null = null;
  private lastError: string | null = null;
  private caffeinate: ChildProcess | null = null;

  /** Keep the Mac awake only while work is running (idle sleep; a closed lid still sleeps). */
  private updateCaffeinate(): void {
    if (this.running.size > 0 && !this.caffeinate) {
      this.caffeinate = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
      this.caffeinate.on("exit", () => (this.caffeinate = null));
    } else if (this.running.size === 0 && this.caffeinate) {
      this.caffeinate.kill();
      this.caffeinate = null;
    }
  }

  private async showNotifications(): Promise<void> {
    for (const n of await this.api.pendingNotifications()) {
      const script = `display notification ${JSON.stringify(n.body.slice(0, 180))} with title ${JSON.stringify("Recruitment agency")} subtitle ${JSON.stringify(n.title.slice(0, 120))}${n.priority === "urgent" ? ' sound name "Glass"' : ""}`;
      await new Promise<void>((resolve) => execFile("/usr/bin/osascript", ["-e", script], () => resolve()));
      await this.api.notificationDelivered(n.id);
    }
  }

  private async heartbeat(): Promise<void> {
    // A gap far beyond the interval means the Mac slept: leases may have lapsed.
    const gap = Date.now() - this.lastBeat;
    this.lastBeat = Date.now();
    if (gap > HEARTBEAT_MS * 3) {
      this.sleepDetectedAt = new Date().toISOString();
      log(`the Mac was asleep or suspended for about ${Math.round(gap / 60_000)} minute(s); lapsed tasks are requeued without counting as failures`);
    }
    const res = await this.api.heartbeat({
      hostname: os.hostname(),
      version: this.config.version,
      claudeCliVersion: this.claude.version,
      claudeAuthMethod: this.claude.loggedIn ? this.claude.authMethod : "none",
      activeTaskCount: this.running.size,
      maxConcurrency: this.config.maxConcurrency,
      startedAt: this.startedAt,
      health: {
        chrome: existsSync(CHROME_BIN),
        poppler: existsSync("/opt/homebrew/bin/pdftotext"),
        gmailConnected: (await loadGmailCredentials()) !== null,
        claudeReady: this.claude.loggedIn,
        browserBusy: [...this.running.values()].some((r) => BROWSER_KINDS.includes(r.task.kind)),
        currentTasks: [...this.running.values()].map((r) => r.task.kind),
        lastError: this.lastError,
        sleepDetectedAt: this.sleepDetectedAt,
      },
    });
    this.leaseSeconds = res.leaseSeconds;
  }

  async start(): Promise<void> {
    log(`starting "${this.config.name}" → ${this.config.apiUrl} (max ${this.config.maxConcurrency} concurrent)`);
    const recovered = await this.api.recover();
    if (recovered) log(`handed back ${recovered} task(s) held by the previous worker process`);
    await this.refreshClaude();
    await this.heartbeat();
    await this.api.log("started", `pid=${process.pid}`);
    this.timers.push(setInterval(() => this.heartbeat().catch((e) => log("heartbeat failed", e)), HEARTBEAT_MS));
    this.timers.push(setInterval(() => this.refreshClaude().catch((e) => log("claude probe failed", e)), CLAUDE_REPROBE_MS));
    this.timers.push(setInterval(() => this.showNotifications().catch((e) => log("notifications failed", e)), NOTIFY_MS));
    this.timers.push(setInterval(() => this.updateCaffeinate(), 5_000));
    void this.loop();
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(t);
        resolve();
      };
    });
    this.wake = null;
  }

  private async loop(): Promise<void> {
    while (!this.stopping) {
      if (this.running.size >= this.config.maxConcurrency) {
        await this.sleep(2_000);
        continue;
      }
      let task: ClaimedTask | null = null;
      try {
        task = await this.api.claim(this.kinds());
      } catch (err) {
        log("claim failed", err);
        await this.sleep(IDLE_POLL_MS);
        continue;
      }
      if (!task) {
        await this.sleep(IDLE_POLL_MS);
        continue;
      }
      if (this.stopping) {
        // SIGTERM arrived while the claim was in flight: hand it straight back.
        await this.api.release(task.taskId, task.leaseToken).catch((e) => log(`release failed for ${task!.taskId}`, e));
        break;
      }
      const entry: RunningTask = { task, abort: new AbortController(), released: false, done: Promise.resolve() };
      this.running.set(task.taskId, entry);
      entry.done = this.execute(entry).finally(() => {
        this.running.delete(task!.taskId);
        this.wake?.();
      });
    }
  }

  private async execute(entry: RunningTask): Promise<void> {
    const { task } = entry;
    const label = task.agent ? `${task.kind} via ${task.agent.key} (${task.agent.model})` : task.kind;
    log(`claimed ${task.taskId} — ${label}, attempt ${task.attempt}`);
    // Keep the lease alive while working; losing it means another attempt owns the task.
    const extender = setInterval(() => {
      this.api.extend(task.taskId, task.leaseToken).catch((err) => {
        if (err instanceof ApiError && err.status === 409) {
          log(`lease lost on ${task.taskId}; abandoning this attempt`);
          entry.released = true;
          entry.abort.abort();
        }
      });
    }, Math.max(20, this.leaseSeconds / 3) * 1000);

    const startedAt = new Date();
    try {
      const result = await runTask(task, { api: this.api, runtime: this.runtime, log: (m) => log(m), signal: entry.abort.signal });
      if (entry.released) return;
      if (result.ok) {
        await this.api.complete(task.taskId, task.leaseToken, result.execution, result.output);
        const x = result.execution;
        log(
          x.executor === "agent"
            ? `completed ${task.taskId} in ${Math.round(x.durationMs / 1000)}s using ${x.modelsUsed.join(", ") || "?"} (auth: ${x.authSource})`
            : `completed ${task.taskId}: ${x.resultExcerpt ?? "done"}`,
        );
      } else {
        await this.api.fail(task.taskId, {
          leaseToken: task.leaseToken,
          execution: result.execution,
          failureKind: result.failureKind,
          message: result.message,
          retryAt: result.retryAt,
          limitScope: result.limitScope,
        });
        log(`task ${task.taskId} failed (${result.failureKind}): ${result.message.slice(0, 200)}`);
        this.lastError = `${task.kind}: ${result.message.slice(0, 200)}`;
        if (result.failureKind === "auth_error") await this.refreshClaude();
      }
    } catch (err) {
      if (entry.released) return;
      // A lease that lapsed (sleep) is not a crash: the server already requeued it.
      if (err instanceof ApiError && err.status === 409) {
        log(`lease on ${task.taskId} lapsed while working; the task was requeued`);
        return;
      }
      log(`task ${task.taskId} crashed`, err);
      this.lastError = `${task.kind}: ${(err as Error).message.slice(0, 200)}`;
      await this.api
        .fail(task.taskId, {
          leaseToken: task.leaseToken,
          execution: { ...deterministicExecution(startedAt, null), executor: task.agent ? "agent" : "deterministic", exitCode: null },
          failureKind: "failed",
          message: `Worker error: ${(err as Error).message}`.slice(0, 2000),
          retryAt: null,
          limitScope: null,
          failureClass: "infrastructure",
        })
        .catch((e) => log(`could not report failure for ${task.taskId}`, e));
    } finally {
      clearInterval(extender);
    }
  }

  /**
   * launchd sends SIGTERM on stop/restart/logout. Stop claiming, kill running
   * agents, and hand their tasks back without consuming an attempt.
   */
  async shutdown(signal: string): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.wake?.();
    this.timers.forEach(clearInterval);
    this.caffeinate?.kill();
    log(`${signal}: releasing ${this.running.size} running task(s)`);
    const releases = [...this.running.values()].map(async (entry) => {
      entry.released = true;
      entry.abort.abort();
      await this.api.release(entry.task.taskId, entry.task.leaseToken).catch((e) => log(`release failed for ${entry.task.taskId}`, e));
    });
    await Promise.race([Promise.all(releases), new Promise((r) => setTimeout(r, 8_000))]);
    await this.api.log("stopped", signal);
  }
}
