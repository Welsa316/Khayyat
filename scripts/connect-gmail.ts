// One-time Gmail connection for the Mac worker (read-only).
//
//   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... npm run gmail:connect
//
// Use your own Google Cloud OAuth client of type "Desktop app" with the Gmail
// API enabled. This opens Google's consent page in your browser for the
// gmail.readonly scope only, receives the code on a localhost port, and stores
// the client and refresh token in the macOS Keychain (never in the database).

import { execFile } from "node:child_process";
import { createServer } from "node:http";
import os from "node:os";
import { promisify } from "node:util";
import { GMAIL_KEYCHAIN_SERVICE } from "../apps/local-worker/src/email/gmail.js";

const exec = promisify(execFile);
const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (a Desktop-app OAuth client from your Google Cloud project).");
  process.exit(1);
}
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const state = crypto.randomUUID();

const server = createServer();
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;
const redirect = `http://127.0.0.1:${port}/callback`;
const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", state }).toString();

console.log(`Opening Google's consent page (read-only Gmail access)...\n${auth.href}\n`);
await exec("/usr/bin/open", [auth.href]).catch(() => undefined);

const code: string = await new Promise((resolve, reject) => {
  server.on("request", (req, res) => {
    const url = new URL(req.url ?? "/", redirect);
    if (url.pathname !== "/callback") return void res.writeHead(404).end();
    if (url.searchParams.get("state") !== state) {
      res.writeHead(400).end("State mismatch.");
      return reject(new Error("OAuth state mismatch"));
    }
    const c = url.searchParams.get("code");
    res.writeHead(200, { "content-type": "text/plain" }).end(c ? "Gmail connected. You can close this tab." : "No code received.");
    c ? resolve(c) : reject(new Error(url.searchParams.get("error") ?? "no code"));
  });
});
server.close();

const res = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, grant_type: "authorization_code" }),
});
const token = (await res.json()) as { refresh_token?: string; scope?: string; error?: string };
if (!token.refresh_token) {
  console.error(`Google did not return a refresh token (${token.error ?? res.status}).`);
  process.exit(1);
}
if (token.scope && token.scope.split(" ").some((s) => s !== SCOPE)) {
  console.error(`Refusing: Google granted more than read-only access (${token.scope}).`);
  process.exit(1);
}
await exec("/usr/bin/security", [
  "add-generic-password", "-U", "-s", GMAIL_KEYCHAIN_SERVICE, "-a", os.userInfo().username, "-l", "Gmail read-only (recruitment agency worker)",
  "-w", JSON.stringify({ clientId, clientSecret, refreshToken: token.refresh_token }),
]);
console.log("Stored in the login Keychain. The worker checks the inbox every 30 minutes from 06:00 to 22:00.");
