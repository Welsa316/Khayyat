// Verify Claude authentication and model selection on this Mac, through the
// exact runtime the worker uses (stripped env, --safe-mode, --json-schema).
//
//   npm run worker:check-claude                 # haiku, sonnet, opus
//
// Fable is never in the default list: in -p mode Claude Code bills a Fable
// request to usage credits without asking once the plan's Fable share is used.
//   npm run worker:check-claude -- sonnet opus  # specific aliases
//
// Each alias costs one tiny structured call against the subscription.

import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { runClaude, toCliJsonSchema } from "@ra/agent-runtime";
import { z } from "zod";

const exec = promisify(execFile);
const aliases = process.argv.slice(2).length ? process.argv.slice(2) : ["haiku", "sonnet", "opus"];

async function keychainToken(): Promise<string | null> {
  try {
    const { stdout } = await exec("/usr/bin/security", ["find-generic-password", "-s", "recruitment-agency-claude-oauth-token", "-a", os.userInfo().username, "-w"]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

const claudeBin = process.env.CLAUDE_BIN ?? path.join(os.homedir(), ".local/bin/claude");
const oauthToken = await keychainToken();
const schema = z.object({ status: z.literal("ok"), selfReportedModel: z.string() });
console.log(`claude: ${claudeBin} · subscription token from Keychain: ${oauthToken ? "yes" : "no (using CLI login)"}\n`);

let failures = 0;
for (const model of aliases) {
  const result = await runClaude(
    {
      model,
      systemPrompt: "You are a connectivity check. Answer only with the requested JSON.",
      userPrompt: 'Return {"status":"ok","selfReportedModel":"<your model name>"}.',
      jsonSchema: toCliJsonSchema(schema),
      tools: [],
      maxTurns: 2,
      timeoutMs: 120_000,
    },
    { claudeBin, oauthToken, allowedAuthSources: (process.env.CLAUDE_ALLOWED_AUTH_SOURCES ?? "none").split(",") },
  );
  const x = result.execution;
  if (result.ok) {
    const parsed = schema.safeParse(result.structuredOutput);
    console.log(
      `${model.padEnd(7)} OK   used=${x.modelsUsed.join(",") || "?"}  auth=${x.authSource}  ${x.durationMs} ms  in/out=${x.inputTokens}/${x.outputTokens}  schema=${parsed.success ? "valid" : "INVALID"}`,
    );
    if (!parsed.success) failures += 1;
  } else {
    failures += 1;
    console.log(`${model.padEnd(7)} FAIL ${result.failureKind}: ${result.message.split("\n")[0]?.slice(0, 160)}  (auth=${x.authSource ?? "?"})`);
  }
}
process.exit(failures ? 1 : 0);
