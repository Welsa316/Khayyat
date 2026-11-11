import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildClaudeArgs, classifyFailure, runClaude, type ClaudeRunRequest } from "./claude-cli.js";
import { parseResetTime } from "./reset-time.js";
import { runAgent } from "./run-agent.js";

// A fake `claude` binary: the scenario is chosen by the prompt it reads on stdin.
const FAKE = `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const scenario = /SCENARIO:(\\w+)/.exec(input)?.[1] ?? "success";
  const out = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
  const result = (extra) => out({ type: "result", subtype: "success", is_error: false, result: "done", num_turns: 1, total_cost_usd: 0.012,
    session_id: "sess-1", usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 },
    modelUsage: { "claude-sonnet-5-5": { costUSD: 0.012 } }, ...extra });
  const init = (src) => out({ type: "system", subtype: "init", apiKeySource: src, session_id: "sess-1", model: "claude-sonnet-5-5" });
  switch (scenario) {
    case "success": init("none"); result({ structured_output: { answer: "forty-two" } }); break;
    case "env": init("none"); result({ structured_output: { answer: process.env.ANTHROPIC_API_KEY ? "LEAKED" : "clean" } }); break;
    case "args": init("none"); result({ structured_output: { answer: process.argv.slice(2).join(" ") } }); break;
    case "schemaarg": {
      const schemaArg = process.argv[process.argv.indexOf("--json-schema") + 1] ?? "";
      init("none"); result({ structured_output: { answer: schemaArg.includes("$schema") ? "has-$schema" : "clean" } }); break;
    }
    case "apikey": init("ANTHROPIC_API_KEY"); setTimeout(() => result({ structured_output: { answer: "billed" } }), 5000); return;
    case "limit": init("none"); out({ type: "result", subtype: "success", is_error: true, result: "You've hit your session limit · resets 3:45pm" }); process.exit(1);
    case "noschema": init("none"); result({}); break;
    case "nullsource": init(null); result({ structured_output: { answer: "billed?" } }); break;
    case "noinit": result({ structured_output: { answer: "unverified" } }); break;
    case "badtoken": out({ type: "result", subtype: "success", is_error: true, result: "Failed to authenticate. API Error: 401 OAuth access token is invalid." }); process.exit(1);
    case "badshape": init("none"); result({ structured_output: { answer: 42 } }); break;
    case "hang": init("none"); setTimeout(() => {}, 60000); return;
  }
});
`;

let bin: string;
const schema = z.object({ answer: z.string() });
const request = (scenario: string, overrides: Partial<ClaudeRunRequest> = {}): ClaudeRunRequest => ({
  model: "sonnet", systemPrompt: "You are a test.", userPrompt: `SCENARIO:${scenario}`, jsonSchema: z.toJSONSchema(schema),
  tools: [], maxTurns: 2, timeoutMs: 10_000, ...overrides,
});
const runtime = () => ({ claudeBin: bin, allowedAuthSources: ["none"] });

beforeAll(async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fake-claude-"));
  bin = path.join(dir, "claude");
  await writeFile(bin, FAKE);
  await chmod(bin, 0o755);
  process.env.ANTHROPIC_API_KEY = "sk-ant-should-never-reach-the-child";
});
afterAll(() => {
  delete process.env.ANTHROPIC_API_KEY;
});

describe("runClaude", () => {
  it("returns structured output and execution metadata", async () => {
    const r = await runClaude(request("success"), runtime());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.structuredOutput).toEqual({ answer: "forty-two" });
    expect(r.execution).toMatchObject({ authSource: "none", modelsUsed: ["claude-sonnet-5-5"], inputTokens: 120, outputTokens: 30, numTurns: 1, sessionId: "sess-1" });
  });

  it("never passes ANTHROPIC_API_KEY to the child process", async () => {
    const r = await runClaude(request("env"), runtime());
    expect(r.ok && r.structuredOutput).toEqual({ answer: "clean" });
  });

  it("passes safe-mode, schema, tool and permission flags", async () => {
    const r = await runClaude(request("args", { tools: ["WebSearch"] }), runtime());
    const args = r.ok ? (r.structuredOutput as { answer: string }).answer : "";
    for (const flag of ["--safe-mode", "--json-schema", "--tools WebSearch", "--strict-mcp-config", "--no-session-persistence", "--permission-mode dontAsk", "--model sonnet"]) {
      expect(args).toContain(flag);
    }
  });

  it("kills a run that reports a paid API key as its auth source", async () => {
    const started = Date.now();
    const r = await runClaude(request("apikey"), runtime());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failureKind).toBe("auth_error");
    expect(r.message).toMatch(/bill the paid API/);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("fails closed when the auth source is null", async () => {
    const r = await runClaude(request("nullsource"), runtime());
    expect(!r.ok && r.failureKind).toBe("auth_error");
  });

  it("fails closed when no init event proves the auth source", async () => {
    const r = await runClaude(request("noinit"), runtime());
    expect(!r.ok && r.failureKind).toBe("auth_error");
  });

  it("classifies the CLI's real invalid-token message as an auth error", async () => {
    const r = await runClaude(request("badtoken"), runtime());
    expect(!r.ok && r.failureKind).toBe("auth_error");
  });

  it("classifies usage limits with a reset time", async () => {
    const r = await runClaude(request("limit"), runtime());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r).toMatchObject({ failureKind: "usage_limited", limitScope: "all" });
    expect(r.retryAt).not.toBeNull();
  });

  it("treats a missing structured result as invalid output", async () => {
    const r = await runClaude(request("noschema"), runtime());
    expect(!r.ok && r.failureKind).toBe("invalid_output");
  });

  it("times out and kills a hung run", async () => {
    const r = await runClaude(request("hang", { timeoutMs: 600 }), runtime());
    expect(!r.ok && r.failureKind).toBe("timed_out");
  });

  it("reports a missing binary as a failure instead of throwing", async () => {
    const r = await runClaude(request("success"), { claudeBin: "/nonexistent/claude", allowedAuthSources: ["none"] });
    expect(!r.ok && r.failureKind).toBe("failed");
  });
});

describe("runAgent", () => {
  const agent = { key: "t", systemPrompt: "s", inputSchema: z.object({ scenario: z.string() }), outputSchema: schema, buildUserPrompt: (i: { scenario: string }) => `SCENARIO:${i.scenario}` };
  const config = { key: "t", model: "sonnet", fallbackModel: null, effort: null, timeoutSeconds: 10, maxTurns: 2, tools: [], allowFable: false };

  it("re-validates structured output with Zod", async () => {
    const ok = await runAgent(agent, config, { scenario: "success" }, runtime());
    expect(ok.ok && ok.output).toEqual({ answer: "forty-two" });
    const bad = await runAgent(agent, config, { scenario: "badshape" }, runtime());
    expect(!bad.ok && bad.failureKind).toBe("invalid_output");
  });

  it("passes the CLI a schema without a $schema tag (the real CLI rejects draft 2020-12)", async () => {
    const r = await runAgent(agent, config, { scenario: "schemaarg" }, runtime());
    expect(r.ok && r.output).toEqual({ answer: "clean" });
  });

  it("refuses a Fable model before any call unless Fable is explicitly allowed", async () => {
    const refused = await runAgent(agent, { ...config, model: "fable" }, { scenario: "success" }, runtime());
    expect(!refused.ok && refused.message).toMatch(/Fable/);
    expect(refused.execution.modelsUsed).toEqual([]);
    const viaFallback = await runAgent(agent, { ...config, fallbackModel: "claude-fable-5-1" }, { scenario: "success" }, runtime());
    expect(viaFallback.ok).toBe(false);
    const allowed = await runAgent(agent, { ...config, model: "fable", allowFable: true }, { scenario: "success" }, runtime());
    expect(allowed.ok).toBe(true);
  });

  it("rejects invalid input before spending a model call", async () => {
    await expect(runAgent(agent, config, { nope: true }, runtime())).rejects.toThrow();
  });
});

describe("failure classification", () => {
  it("scopes model-family limits", () => {
    expect(classifyFailure("You've hit your Opus limit · resets 6pm")).toMatchObject({ kind: "usage_limited", limitScope: "model:opus" });
    expect(classifyFailure("You've hit your weekly limit · resets Mon 12:00am")).toMatchObject({ kind: "usage_limited", limitScope: "all" });
    expect(classifyFailure("Not logged in · Please run /login").kind).toBe("auth_error");
    expect(classifyFailure("ECONNRESET").kind).toBe("failed");
  });

  it("parses reset hints in local time", () => {
    const now = new Date(2026, 10, 11, 14, 0); // Wed 2pm local
    expect(parseResetTime("resets 3:45pm", now)).toEqual(new Date(2026, 10, 11, 15, 45));
    expect(parseResetTime("resets 9am", now)).toEqual(new Date(2026, 10, 12, 9, 0)); // already past → tomorrow
    expect(parseResetTime("resets Mon 12:00am", now)).toEqual(new Date(2026, 10, 16, 0, 0));
    expect(parseResetTime("usage limit reached|1767830400", now)).toEqual(new Date(1767830400 * 1000));
    expect(parseResetTime("no hint here", now)).toBeNull();
  });

  it("builds a fallback flag only when configured", () => {
    expect(buildClaudeArgs(request("x"))).not.toContain("--fallback-model");
    expect(buildClaudeArgs(request("x", { fallbackModel: "opus" }))).toContain("--fallback-model");
  });
});
