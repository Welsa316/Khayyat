// Check every agent's output schema against the real Claude CLI's
// --json-schema validator. The CLI validates the schema before it
// authenticates, so this runs without spending any usage:
// "schema accepted" means the CLI moved past schema validation.
//
//   npm run agents:verify-schemas

import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildClaudeArgs, toCliJsonSchema } from "@ra/agent-runtime";
import { AGENTS } from "@ra/agents";
import { z } from "zod";

const exec = promisify(execFile);
const claudeBin = process.env.CLAUDE_BIN ?? path.join(os.homedir(), ".local/bin/claude");
const cwd = await mkdtemp(path.join(os.tmpdir(), "ra-schema-"));
// No credentials at all: validation must fail on auth, never on the schema.
const env = { PATH: process.env.PATH, HOME: path.join(cwd, "home"), TMPDIR: os.tmpdir() };

async function check(label: string, jsonSchema: unknown): Promise<boolean> {
  const args = [
    ...buildClaudeArgs({ model: "haiku", systemPrompt: "schema check", userPrompt: "", jsonSchema, tools: [], maxTurns: 1, timeoutMs: 30_000 }),
    "ping", // a prompt, so the CLI gets past input checks to schema validation
  ];
  let output = "";
  try {
    const { stdout, stderr } = await exec(claudeBin, args, { cwd, env, timeout: 30_000 });
    output = stdout + stderr;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    output = `${e.stdout ?? ""}${e.stderr ?? ""}${e.message}`;
  }
  // Only the CLI's own validator message counts; the echoed command line
  // contains "--json-schema" and must not match.
  const schemaError = /is not a valid JSON Schema[^\n"]*/i.exec(output);
  const resultLine = /"result":"([^"]{0,140})/.exec(output)?.[1];
  const reason = schemaError ? schemaError[0].slice(0, 160) : `schema accepted (CLI then said: ${resultLine ?? output.split("\n").filter(Boolean).pop()?.slice(0, 120)})`;
  console.log(`${schemaError ? "REJECTED" : "ok      "}  ${label.padEnd(32)} ${reason}`);
  return !schemaError;
}

// Control: Zod's default draft 2020-12 output must be rejected, or this check proves nothing.
const control = await check("(control) draft-2020-12 schema", z.toJSONSchema(z.object({ a: z.string() })));
if (control) {
  console.error("Control schema was not rejected — this instrument cannot detect schema errors.");
  process.exit(2);
}
let rejected = 0;
for (const agent of AGENTS) {
  if (!(await check(agent.key, toCliJsonSchema(agent.outputSchema)))) rejected += 1;
}
process.exit(rejected ? 1 : 0);
