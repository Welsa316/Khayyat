// Register this Mac as a worker and store its token in the macOS Keychain.
//
//   WORKER_API_URL=https://<railway-domain> npm run worker:register
//
// Signs in with the dashboard password (ADMIN_PASSWORD, the Keychain, or a
// prompt), asks the API for a new worker token, and writes it straight into the
// login Keychain. The token is never printed or written to disk.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { apiUrl, signIn } from "./admin-session.js";

const exec = promisify(execFile);
const name = process.env.WORKER_NAME ?? "walid-mac";
const SERVICE = "recruitment-agency-worker-token";

const url = apiUrl();
const cookie = await signIn(url);
const res = await fetch(`${url}/api/workers`, {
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
console.log(`Worker "${name}" registered with ${url}; token stored in the login Keychain (${SERVICE}/${name}).`);
