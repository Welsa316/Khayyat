import os from "node:os";
import { runAgent, type ClaudeRuntimeOptions } from "@ra/agent-runtime";
import { getAgent } from "@ra/agents";
import type { ClaimedTask, ExecutionReport, TaskKind } from "@ra/shared";
import { ApiClient, ApiError } from "./api-client.js";
import { probeClaude, type ClaudeStatus, type WorkerConfig } from "./config.js";
import { discoveryTaskInputSchema, runDiscovery } from "./discovery/run-discovery.js";

const ALL_KINDS: TaskKind[] = ["discovery_fetch", "recruiter_triage", "eligibility_evaluation", "daily_report"];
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

function deterministicExecution(startedAt: Date, resultExcerpt: string | null): ExecutionReport {
  const finished = new Date();
  return {
    executor: "deterministic", modelRequested: null, modelsUsed: [], authSource: null, sessionId: null,
    startedAt: startedAt.toISOString(), finishedAt: finished.toISOString(), durationMs: finished.getTime() - startedAt.getTime(),
    numTurns: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheCreationTokens: null,
    notionalCostUsd: null, exitCode: 0, resultExcerpt,
  };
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

  /** Agent work is only claimed when Claude can authenticate; discovery always can. */
  private kinds(): TaskKind[] {
    return this.claude.loggedIn ? ALL_KINDS : ["discovery_fetch"];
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

  private async heartbeat(): Promise<void> {
    const res = await this.api.heartbeat({
      hostname: os.hostname(),
      version: this.config.version,
      claudeCliVersion: this.claude.version,
      claudeAuthMethod: this.claude.loggedIn ? this.claude.authMethod : "none",
      activeTaskCount: this.running.size,
      maxConcurrency: this.config.maxConcurrency,
      startedAt: this.startedAt,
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
      if (task.kind === "discovery_fetch") {
        const input = discoveryTaskInputSchema.parse(task.input);
        const output = await runDiscovery(input, (m) => log(m), entry.abort.signal);
        if (entry.released) return;
        const ok = output.sources.filter((s) => s.status === "ok").length;
        await this.api.complete(
          task.taskId,
          task.leaseToken,
          deterministicExecution(startedAt, `${ok}/${output.sources.length} sources fetched, ${output.postings.length} postings in a category`),
          output,
        );
        log(`completed ${task.taskId}: ${output.postings.length} postings submitted`);
        return;
      }
      if (!task.agent) throw new Error(`task ${task.kind} has no agent configuration`);
      const result = await runAgent(getAgent(task.agent.key), task.agent, task.input, this.runtime, entry.abort.signal);
      if (entry.released) return;
      if (result.ok) {
        await this.api.complete(task.taskId, task.leaseToken, result.execution, result.output);
        log(`completed ${task.taskId} in ${Math.round(result.execution.durationMs / 1000)}s using ${result.execution.modelsUsed.join(", ") || "?"} (auth: ${result.execution.authSource})`);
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
        if (result.failureKind === "auth_error") await this.refreshClaude();
      }
    } catch (err) {
      if (entry.released) return;
      log(`task ${task.taskId} crashed`, err);
      await this.api
        .fail(task.taskId, {
          leaseToken: task.leaseToken,
          execution: { ...deterministicExecution(startedAt, null), executor: task.agent ? "agent" : "deterministic", exitCode: null },
          failureKind: "failed",
          message: `Worker error: ${(err as Error).message}`.slice(0, 2000),
          retryAt: null,
          limitScope: null,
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
