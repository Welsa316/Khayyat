import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { modelFamily, type ExecutionReport, type FailureKind } from "@ra/shared";
import { z } from "zod";
import { parseResetTime } from "./reset-time.js";

// Runs one Claude Code agent turn as a subprocess: `claude -p` with
// stream-json output and a JSON Schema for structured output. This is the
// documented route for non-SDK callers (Agent SDK overview: "run the CLI as a
// subprocess with the -p flag") and it authenticates with the Mac's own
// Claude subscription login.

export interface ClaudeRunRequest {
  model: string;
  fallbackModel?: string | null;
  effort?: string | null;
  systemPrompt: string;
  userPrompt: string;
  /** JSON Schema the final answer must satisfy (passed to --json-schema). */
  jsonSchema: unknown;
  tools: string[];
  maxTurns: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ClaudeRuntimeOptions {
  claudeBin: string;
  /** Optional long-lived subscription token from `claude setup-token`. */
  oauthToken?: string | null;
  /**
   * apiKeySource values that prove the run uses the subscription, not a paid
   * API key. Anything else aborts the run before it can bill.
   */
  allowedAuthSources: string[];
}

export type ClaudeRunResult =
  | { ok: true; structuredOutput: unknown; execution: ExecutionReport }
  | {
      ok: false;
      failureKind: FailureKind;
      message: string;
      retryAt: string | null;
      limitScope: string | null;
      execution: ExecutionReport;
    };

// Tolerant on purpose: an init event must never fail to parse (and so skip
// the auth-source check) because some field is null or newly shaped.
const initEventSchema = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  apiKeySource: z.unknown().optional(),
  session_id: z.unknown().optional(),
});

const resultEventSchema = z.object({
  type: z.literal("result"),
  subtype: z.string(),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  session_id: z.string().optional(),
  num_turns: z.number().optional(),
  duration_ms: z.number().optional(),
  total_cost_usd: z.number().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
    })
    .partial()
    .optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

const USAGE_LIMIT = /hit your (session|weekly|opus|sonnet|fable|haiku|usage)\s+limit|usage limit reached|claude ai usage limit/i;
const AUTH_FAILURE = /not logged in|please run \/login|\/login to|invalid api key|authentication[_ ]error|failed to authenticate|oauth (access )?token (is invalid|has expired|expired|has been revoked)|invalid bearer|api error: 401|401 unauthorized/i;

/** Classify CLI failure text; usage limits pause rather than burn retries. */
export function classifyFailure(text: string, now = new Date()): { kind: FailureKind; retryAt: string | null; limitScope: string | null } {
  const limit = USAGE_LIMIT.exec(text);
  if (limit) {
    const which = (limit[1] ?? "").toLowerCase();
    const scope = ["opus", "sonnet", "fable", "haiku"].includes(which) ? `model:${which}` : "all";
    const reset = parseResetTime(text, now);
    return { kind: "usage_limited", retryAt: reset?.toISOString() ?? null, limitScope: scope };
  }
  if (AUTH_FAILURE.test(text)) return { kind: "auth_error", retryAt: null, limitScope: null };
  return { kind: "failed", retryAt: null, limitScope: null };
}

function childEnv(oauthToken?: string | null): NodeJS.ProcessEnv {
  // Whitelist, never blacklist: ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN /
  // cloud-provider flags would outrank the subscription and bill the API.
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SHELL", "TZ"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  if (oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  return env;
}

export function buildClaudeArgs(req: ClaudeRunRequest): string[] {
  const args = [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--model", req.model,
    "--system-prompt", req.systemPrompt,
    "--json-schema", JSON.stringify(req.jsonSchema),
    "--tools", req.tools.join(","),
    "--max-turns", String(req.maxTurns),
    "--permission-mode", "dontAsk",
    "--permission-prompts", "none",
    // No user hooks, plugins, skills, CLAUDE.md or MCP servers in agent runs:
    // they would add cost, side effects and context the agent must not see.
    "--safe-mode",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--no-chrome",
  ];
  if (req.fallbackModel) args.push("--fallback-model", req.fallbackModel);
  if (req.effort) args.push("--effort", req.effort);
  return args;
}

function emptyExecution(model: string, startedAt: Date): ExecutionReport {
  return {
    executor: "agent",
    modelRequested: model,
    modelsUsed: [],
    authSource: null,
    sessionId: null,
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
    durationMs: 0,
    numTurns: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    notionalCostUsd: null,
    exitCode: null,
    resultExcerpt: null,
  };
}

export async function runClaude(req: ClaudeRunRequest, opts: ClaudeRuntimeOptions): Promise<ClaudeRunResult> {
  const startedAt = new Date();
  const execution = emptyExecution(req.model, startedAt);
  // An empty, throwaway working directory: the agent has no project files to
  // read and nothing it writes survives the run.
  const cwd = await mkdtemp(path.join(os.tmpdir(), "ra-agent-"));
  try {
    return await new Promise<ClaudeRunResult>((resolve) => {
      const child = spawn(opts.claudeBin, buildClaudeArgs(req), {
        cwd,
        env: childEnv(opts.oauthToken),
        stdio: ["pipe", "pipe", "pipe"],
        detached: true, // own process group, so a timeout kills any children too
      });
      let stdoutBuffer = "";
      let stderr = "";
      let resultEvent: z.infer<typeof resultEventSchema> | null = null;
      let abortReason: { kind: FailureKind; message: string } | null = null;
      // Fail closed: a run is only accepted after its init event proved the
      // auth source is the subscription.
      let authVerified = false;
      let settled = false;

      const kill = () => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const timer = setTimeout(() => {
        abortReason = { kind: "timed_out", message: `Agent exceeded its ${Math.round(req.timeoutMs / 1000)}s timeout.` };
        kill();
      }, req.timeoutMs);
      const onAbort = () => {
        abortReason = { kind: "failed", message: "Run cancelled by worker shutdown." };
        kill();
      };
      req.signal?.addEventListener("abort", onAbort, { once: true });

      const handleLine = (line: string) => {
        if (!line.trim()) return;
        let event: unknown;
        try {
          event = JSON.parse(line);
        } catch {
          return; // non-JSON noise
        }
        const init = initEventSchema.safeParse(event);
        if (init.success) {
          const source = typeof init.data.apiKeySource === "string" ? init.data.apiKeySource : "(missing)";
          execution.authSource = source;
          execution.sessionId = typeof init.data.session_id === "string" ? init.data.session_id : null;
          if (opts.allowedAuthSources.includes(source)) {
            authVerified = true;
          } else {
            abortReason = {
              kind: "auth_error",
              message: `Refusing to run: Claude reported auth source "${source}", which is not the subscription login (allowed: ${opts.allowedAuthSources.join(", ")}). This would bill the paid API.`,
            };
            kill();
          }
          return;
        }
        const result = resultEventSchema.safeParse(event);
        if (result.success) resultEvent = result.data;
      };

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdoutBuffer += chunk;
        let nl: number;
        while ((nl = stdoutBuffer.indexOf("\n")) >= 0) {
          handleLine(stdoutBuffer.slice(0, nl));
          stdoutBuffer = stdoutBuffer.slice(nl + 1);
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (stderr.length < 20_000) stderr += chunk;
      });
      child.stdin.end(req.userPrompt);

      const finish = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        req.signal?.removeEventListener("abort", onAbort);
        if (stdoutBuffer) handleLine(stdoutBuffer);

        const finishedAt = new Date();
        execution.finishedAt = finishedAt.toISOString();
        execution.durationMs = finishedAt.getTime() - startedAt.getTime();
        execution.exitCode = exitCode;
        const r = resultEvent as z.infer<typeof resultEventSchema> | null;
        if (r) {
          execution.sessionId = r.session_id ?? execution.sessionId;
          execution.numTurns = r.num_turns ?? null;
          execution.inputTokens = r.usage?.input_tokens ?? null;
          execution.outputTokens = r.usage?.output_tokens ?? null;
          execution.cacheReadTokens = r.usage?.cache_read_input_tokens ?? null;
          execution.cacheCreationTokens = r.usage?.cache_creation_input_tokens ?? null;
          execution.notionalCostUsd = r.total_cost_usd ?? null;
          execution.modelsUsed = Object.keys(r.modelUsage ?? {});
          execution.resultExcerpt = (r.result ?? "").slice(0, 2000) || null;
        }

        const fail = (kind: FailureKind, message: string, retryAt: string | null = null, limitScope: string | null = null) =>
          resolve({ ok: false, failureKind: kind, message, retryAt, limitScope, execution });

        if (abortReason) return fail(abortReason.kind, abortReason.message);
        const errorText = [r?.result, stderr].filter(Boolean).join("\n").trim();
        if (!r || r.is_error || r.subtype !== "success" || exitCode !== 0) {
          const text = errorText || `claude exited with code ${exitCode} and no result event`;
          const c = classifyFailure(text);
          return fail(c.kind, text.slice(0, 2000), c.retryAt, c.limitScope);
        }
        if (!authVerified) {
          return fail("auth_error", "Run finished without an init event proving subscription auth; result refused rather than accepted unverified.");
        }
        if (r.structured_output === undefined) {
          return fail("invalid_output", "Run finished without structured output matching the schema.");
        }
        resolve({ ok: true, structuredOutput: r.structured_output, execution });
      };

      child.on("error", (err) => {
        abortReason = { kind: "failed", message: `Could not start claude (${opts.claudeBin}): ${err.message}` };
        finish(null);
      });
      child.on("close", (code) => finish(code));
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/** Usage-limit scope for a model, as stored in usage_blocks. */
export function scopeForModel(model: string): string {
  return `model:${modelFamily(model)}`;
}
