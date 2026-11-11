import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// A small Chrome DevTools Protocol client over Node's built-in WebSocket. It
// drives the Chrome already installed on the Mac (no browser download, no
// third-party automation package) for two jobs: printing documents to PDF in
// a headless instance, and preparing application forms in a visible window
// with the agency's own profile (never Walid's personal browser profile).

export const CHROME_BIN = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export class CdpSession {
  constructor(
    readonly sessionId: string | null,
    private readonly root: CdpConnection,
  ) {}

  send<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    return this.root.send(method, params, this.sessionId, timeoutMs);
  }

  on(event: string, fn: (params: any) => void): void {
    this.root.on(event, fn, this.sessionId);
  }

  waitFor(event: string, timeoutMs = 30_000): Promise<any> {
    return this.root.waitFor(event, this.sessionId, timeoutMs);
  }
}

export class CdpConnection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, ((params: any) => void)[]>();

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message}${msg.error.data ? `: ${msg.error.data}` : ""}`));
        else p.resolve(msg.result);
        return;
      }
      if (msg.method) {
        const key = `${msg.sessionId ?? ""}|${msg.method}`;
        for (const fn of this.listeners.get(key) ?? []) fn(msg.params);
      }
    });
    ws.addEventListener("close", () => {
      for (const p of this.pending.values()) p.reject(new Error("Chrome connection closed"));
      this.pending.clear();
    });
  }

  static async connect(wsUrl: string): Promise<CdpConnection> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error(`Could not connect to Chrome at ${wsUrl}`)), { once: true });
    });
    return new CdpConnection(ws);
  }

  send<T = any>(method: string, params: Record<string, unknown>, sessionId: string | null, timeoutMs = 30_000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chrome did not answer ${method} within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(event: string, fn: (params: any) => void, sessionId: string | null): void {
    const key = `${sessionId ?? ""}|${event}`;
    this.listeners.set(key, [...(this.listeners.get(key) ?? []), fn]);
  }

  waitFor(event: string, sessionId: string | null, timeoutMs: number): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
      this.on(
        event,
        (params) => {
          clearTimeout(timer);
          resolve(params);
        },
        sessionId,
      );
    });
  }

  /** Open a new tab and attach to it. */
  async newPage(url = "about:blank"): Promise<CdpSession> {
    const { targetId } = await this.send<{ targetId: string }>("Target.createTarget", { url }, null);
    const { sessionId } = await this.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }, null);
    const session = new CdpSession(sessionId, this);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("DOM.enable");
    return session;
  }

  close(): void {
    this.ws.close();
  }
}

export interface ChromeInstance {
  connection: CdpConnection;
  process: ChildProcess | null;
  /** Close the browser (headless) or just disconnect, leaving the window open (visible). */
  dispose(opts?: { keepOpen?: boolean }): Promise<void>;
}

/**
 * Launch Chrome with remote debugging on a random port and an isolated
 * profile directory. `headless` instances get a throwaway profile.
 */
export async function launchChrome(opts: { headless: boolean; profileDir?: string; timeoutMs?: number }): Promise<ChromeInstance> {
  if (!existsSync(CHROME_BIN)) throw new Error(`Google Chrome not found at ${CHROME_BIN}`);
  const profileDir = opts.profileDir ?? path.join(os.tmpdir(), `ra-chrome-${process.pid}-${Date.now()}`);
  await mkdir(profileDir, { recursive: true });
  const portFile = path.join(profileDir, "DevToolsActivePort");
  // A window left open for Walid on this profile is reused, not fought over:
  // a second Chrome on the same profile would just hand off to it.
  if (opts.profileDir && !opts.headless) {
    const existing = await readFile(portFile, "utf8").catch(() => "");
    const [oldPort, oldPath] = existing.trim().split("\n");
    if (oldPort && oldPath) {
      const reused = await CdpConnection.connect(`ws://127.0.0.1:${oldPort}${oldPath}`).catch(() => null);
      if (reused) {
        return {
          connection: reused,
          process: null,
          async dispose() {
            reused.close();
          },
        };
      }
    }
  }
  await rm(portFile, { force: true });
  const args = [
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-extensions",
    ...(opts.headless ? ["--headless=new", "--disable-gpu", "--hide-scrollbars"] : ["--new-window"]),
    "about:blank",
  ];
  const child = spawn(CHROME_BIN, args, { stdio: "ignore", detached: !opts.headless });
  if (!opts.headless) child.unref();
  const deadline = Date.now() + (opts.timeoutMs ?? 15_000);
  let content = "";
  while (Date.now() < deadline) {
    content = await readFile(portFile, "utf8").catch(() => "");
    if (content.includes("\n")) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const [port, wsPath] = content.trim().split("\n");
  if (!port || !wsPath) {
    child.kill();
    throw new Error("Chrome started but did not report a DevTools port.");
  }
  const connection = await CdpConnection.connect(`ws://127.0.0.1:${port}${wsPath}`);
  return {
    connection,
    process: child,
    async dispose({ keepOpen } = {}) {
      if (keepOpen) {
        connection.close();
        return;
      }
      await connection.send("Browser.close", {}, null, 5_000).catch(() => undefined);
      connection.close();
      if (opts.headless && !opts.profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

/** Evaluate an expression in the page and return its JSON value. */
export async function evaluate<T>(page: CdpSession, expression: string, timeoutMs = 30_000): Promise<T> {
  const result = await page.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    timeoutMs,
  );
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value as T;
}

export async function navigate(page: CdpSession, url: string, timeoutMs = 45_000): Promise<void> {
  const loaded = page.waitFor("Page.loadEventFired", timeoutMs);
  const nav = await page.send<{ errorText?: string }>("Page.navigate", { url }, timeoutMs);
  if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`);
  await loaded;
}
