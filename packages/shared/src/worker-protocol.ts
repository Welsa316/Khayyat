import { z } from "zod";
import { FAILURE_CLASSES, FAILURE_KINDS, TASK_KINDS } from "./constants.js";

// HTTP contract between the Railway API and the local Mac worker.

export const heartbeatRequestSchema = z.object({
  hostname: z.string(),
  version: z.string(),
  claudeCliVersion: z.string().nullable(),
  claudeAuthMethod: z.string().nullable(),
  activeTaskCount: z.number().int().nonnegative(),
  maxConcurrency: z.number().int().min(1).max(8),
  startedAt: z.string(),
  health: z
    .object({
      chrome: z.boolean(),
      poppler: z.boolean(),
      gmailConnected: z.boolean(),
      claudeReady: z.boolean(),
      browserBusy: z.boolean(),
      currentTasks: z.array(z.string()),
      lastError: z.string().nullable(),
      sleepDetectedAt: z.string().nullable(),
    })
    .optional(),
});
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;

export const claimRequestSchema = z.object({
  kinds: z.array(z.enum(TASK_KINDS)).min(1),
});

export const claimedAgentSchema = z.object({
  key: z.string(),
  model: z.string(),
  fallbackModel: z.string().nullable(),
  effort: z.string().nullable(),
  timeoutSeconds: z.number().int(),
  maxTurns: z.number().int(),
  tools: z.array(z.string()),
  /** Unattended Fable runs can bill usage credits; the worker refuses Fable unless this is true. */
  allowFable: z.boolean().default(false),
});
export type ClaimedAgent = z.infer<typeof claimedAgentSchema>;

export const claimedTaskSchema = z.object({
  taskId: z.string().uuid(),
  kind: z.enum(TASK_KINDS),
  attempt: z.number().int().positive(),
  leaseToken: z.string().uuid(),
  leaseExpiresAt: z.string(),
  agent: claimedAgentSchema.nullable(),
  input: z.unknown(),
});
export type ClaimedTask = z.infer<typeof claimedTaskSchema>;

export const executionReportSchema = z.object({
  executor: z.enum(["agent", "deterministic"]),
  modelRequested: z.string().nullable(),
  modelsUsed: z.array(z.string()),
  authSource: z.string().nullable(),
  sessionId: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string(),
  durationMs: z.number().int().nonnegative(),
  numTurns: z.number().int().nullable(),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  cacheReadTokens: z.number().int().nullable(),
  cacheCreationTokens: z.number().int().nullable(),
  notionalCostUsd: z.number().nullable(),
  exitCode: z.number().int().nullable(),
  resultExcerpt: z.string().nullable(),
});
export type ExecutionReport = z.infer<typeof executionReportSchema>;

export const completeRequestSchema = z.object({
  leaseToken: z.string().uuid(),
  execution: executionReportSchema,
  output: z.unknown(),
});

export const failRequestSchema = z.object({
  leaseToken: z.string().uuid(),
  execution: executionReportSchema,
  failureKind: z.enum(FAILURE_KINDS),
  message: z.string(),
  /** For usage_limited: when the limit resets, if the CLI said. */
  retryAt: z.string().nullable(),
  /** For usage_limited: 'all' or 'model:<family>'. */
  limitScope: z.string().nullable(),
  /** Optional: the reporter's own classification. Derived from the kind when absent. */
  failureClass: z.enum(FAILURE_CLASSES).optional(),
});
export type FailRequest = z.infer<typeof failRequestSchema>;

export const leaseRequestSchema = z.object({
  leaseToken: z.string().uuid(),
});
