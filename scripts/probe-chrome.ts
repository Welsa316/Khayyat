// Does Claude in Chrome load for the worker's runtime? Runs one tiny Haiku
// call with --chrome under the worker's subscription token and reports which
// browser tools and MCP servers the CLI's init event actually lists.
//
//   npx tsx scripts/probe-chrome.ts

import { execFile, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const claudeBin = process.env.CLAUDE_BIN ?? path.join(os.homedir(), ".local/bin/claude");
const token = await exec("/usr/bin/security", ["find-generic-password", "-s", "recruitment-agency-claude-oauth-token", "-a", os.userInfo().username, "-w"])
  .then((r) => r.stdout.trim())
  .catch(() => "");

const env: Record<string, string> = { HOME: os.homedir(), PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "en_US.UTF-8" };
if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;

const child = spawn(
  claudeBin,
  ["-p", "--output-format", "stream-json", "--verbose", "--chrome", "--model", "haiku", "--max-turns", "1", "--no-session-persistence", "Reply with the single word ok."],
  { env, cwd: os.tmpdir(), stdio: ["ignore", "pipe", "pipe"] },
);
let buf = "";
let stderr = "";
child.stdout.on("data", (d) => (buf += d));
child.stderr.on("data", (d) => (stderr += d));
const code: number = await new Promise((r) => child.on("close", (c) => r(c ?? -1)));

for (const line of buf.split("\n")) {
  if (!line.trim()) continue;
  const ev = JSON.parse(line);
  if (ev.type === "system" && ev.subtype === "init") {
    const tools: string[] = ev.tools ?? [];
    const browser = tools.filter((t) => /chrome|browser/i.test(t));
    console.log(`auth source: ${JSON.stringify(ev.apiKeySource)}  model: ${ev.model}`);
    console.log(`tools listed: ${tools.length}; browser tools: ${browser.length ? browser.join(", ") : "none"}`);
    console.log(`mcp servers: ${JSON.stringify(ev.mcp_servers ?? [])}`);
  }
  if (ev.type === "result") console.log(`result: ${ev.subtype} is_error=${ev.is_error}`);
}
if (stderr.trim()) console.log(`stderr: ${stderr.trim().slice(0, 400)}`);
console.log(`exit: ${code}`);
