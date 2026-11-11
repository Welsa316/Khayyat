import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

// Secrets live in the macOS login Keychain, never in files or the cloud DB.
export const KEYCHAIN_SERVICE_WORKER = "recruitment-agency-worker-token";
export const KEYCHAIN_SERVICE_CLAUDE = "recruitment-agency-claude-oauth-token";

export async function readKeychain(service: string, account: string): Promise<string | null> {
  try {
    const { stdout } = await exec("/usr/bin/security", ["find-generic-password", "-s", service, "-a", account, "-w"]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export interface WorkerConfig {
  apiUrl: string;
  name: string;
  token: string;
  claudeBin: string;
  claudeOauthToken: string | null;
  maxConcurrency: number;
  /** apiKeySource values accepted as "the subscription" (verified empirically; see docs). */
  allowedAuthSources: string[];
  version: string;
}

function findClaude(): string {
  const candidates = [
    process.env.CLAUDE_BIN,
    path.join(os.homedir(), ".local/bin/claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => existsSync(p)) ?? "claude";
}

export async function loadWorkerConfig(): Promise<WorkerConfig> {
  const name = process.env.WORKER_NAME ?? "walid-mac";
  const apiUrl = (process.env.WORKER_API_URL ?? "http://localhost:3000").replace(/\/$/, "");
  if (!/^https:\/\//.test(apiUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(apiUrl)) {
    throw new Error(`WORKER_API_URL must be https (or localhost for development): ${apiUrl}`);
  }
  const token = process.env.WORKER_TOKEN ?? (await readKeychain(KEYCHAIN_SERVICE_WORKER, name));
  if (!token) {
    throw new Error(`No worker token. Run "npm run worker:register" (stores it in the Keychain under ${KEYCHAIN_SERVICE_WORKER}/${name}).`);
  }
  return {
    apiUrl,
    name,
    token,
    claudeBin: findClaude(),
    claudeOauthToken: await readKeychain(KEYCHAIN_SERVICE_CLAUDE, os.userInfo().username),
    maxConcurrency: Math.min(Math.max(Number(process.env.WORKER_MAX_CONCURRENCY ?? 2), 1), 8),
    allowedAuthSources: (process.env.CLAUDE_ALLOWED_AUTH_SOURCES ?? "none").split(",").map((s) => s.trim()),
    version: "0.1.0",
  };
}

export interface ClaudeStatus {
  version: string | null;
  loggedIn: boolean;
  authMethod: string | null;
}

/** `claude --version` and `claude auth status` (JSON), with the worker's own env. */
export async function probeClaude(bin: string, oauthToken: string | null): Promise<ClaudeStatus> {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: os.homedir(), USER: os.userInfo().username };
  if (oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  let version: string | null = null;
  try {
    version = (await exec(bin, ["--version"], { env, timeout: 15_000 })).stdout.trim().split(/\s/)[0] ?? null;
  } catch {
    return { version: null, loggedIn: false, authMethod: null };
  }
  try {
    const { stdout } = await exec(bin, ["auth", "status"], { env, timeout: 15_000 });
    const status = JSON.parse(stdout) as { loggedIn?: boolean; authMethod?: string };
    return { version, loggedIn: Boolean(status.loggedIn), authMethod: status.authMethod ?? null };
  } catch (err) {
    // `auth status` exits 1 when logged out but still prints JSON.
    const out = (err as { stdout?: string }).stdout;
    try {
      const status = JSON.parse(out ?? "") as { loggedIn?: boolean; authMethod?: string };
      return { version, loggedIn: Boolean(status.loggedIn), authMethod: status.authMethod ?? null };
    } catch {
      return { version, loggedIn: false, authMethod: null };
    }
  }
}
