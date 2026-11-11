// Register this Mac as a worker and store its token in the macOS Keychain.
//
//   WORKER_API_URL=https://<railway-domain> npm run worker:register
//
// Signs in with the dashboard password (ADMIN_PASSWORD env var, or prompted),
// asks the API for a new worker token, and writes it straight into the login
// Keychain. The token is never printed or written to disk.

import { execFile } from "node:child_process";
import readline from "node:readline";
import { promisify } from "node:util";

const exec = promisify(execFile);
const apiUrl = (process.env.WORKER_API_URL ?? "").replace(/\/$/, "");
const name = process.env.WORKER_NAME ?? "walid-mac";
const SERVICE = "recruitment-agency-worker-token";

if (!/^https:\/\/|^http:\/\/localhost/.test(apiUrl)) {
  console.error("Set WORKER_API_URL to the Railway URL (https://...) or http://localhost:3000.");
  process.exit(1);
}

async function promptHidden(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  out._writeToOutput = (s: string) => {
    if (s.includes(question)) out.output.write(s);
  };
  const answer = await new Promise<string>((resolve) => rl.question(question, resolve));
  rl.close();
  process.stdout.write("\n");
  return answer;
}

const password = process.env.ADMIN_PASSWORD ?? (await promptHidden("Dashboard password: "));
const login = await fetch(`${apiUrl}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password }),
});
if (!login.ok) {
  console.error(`Sign-in failed: ${login.status} ${await login.text()}`);
  process.exit(1);
}
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;

const res = await fetch(`${apiUrl}/api/workers`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ name }),
});
if (!res.ok) {
  console.error(`Registration failed: ${res.status} ${await res.text()}`);
  process.exit(1);
}
const { token } = (await res.json()) as { token: string };
await exec("/usr/bin/security", ["add-generic-password", "-U", "-s", SERVICE, "-a", name, "-l", "Recruitment agency worker token", "-w", token]);
console.log(`Worker "${name}" registered; token stored in the login Keychain (${SERVICE}/${name}).`);
