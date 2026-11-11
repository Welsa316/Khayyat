// Shared by the admin scripts: resolve the API URL and sign in with the
// dashboard password from ADMIN_PASSWORD, the macOS Keychain, or a prompt.
import { execFile } from "node:child_process";
import readline from "node:readline";
import { promisify } from "node:util";

const exec = promisify(execFile);

export function apiUrl(): string {
  const url = (process.env.API_URL ?? process.env.WORKER_API_URL ?? "").replace(/\/$/, "");
  if (!/^https:\/\/|^http:\/\/localhost/.test(url)) {
    console.error("Set API_URL (or WORKER_API_URL) to the Railway URL (https://...) or http://localhost:3100.");
    process.exit(1);
  }
  return url;
}

async function keychainPassword(): Promise<string | null> {
  try {
    const { stdout } = await exec("/usr/bin/security", ["find-generic-password", "-s", "recruitment-agency-dashboard", "-a", "admin", "-w"]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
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

/** Returns a Cookie header value for an authenticated dashboard session. */
export async function signIn(url: string): Promise<string> {
  const password = process.env.ADMIN_PASSWORD ?? (await keychainPassword()) ?? (await promptHidden("Dashboard password: "));
  const res = await fetch(`${url}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    console.error(`Sign-in failed: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  return (res.headers.get("set-cookie") ?? "").split(";")[0]!;
}
