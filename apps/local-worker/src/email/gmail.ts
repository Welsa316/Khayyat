import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import type { EmailMessage, EmailSyncOutput } from "@ra/shared";

// Read-only Gmail access through Google's official API, with Walid's own OAuth
// client (gmail.readonly scope). Credentials and the refresh token live in the
// Mac Keychain only, never in the database. The worker reads only messages
// matching the narrow query the API supplies (ATS senders, employer domains,
// employer names); it never modifies, labels, archives or sends anything.

const exec = promisify(execFile);
export const GMAIL_KEYCHAIN_SERVICE = "recruitment-agency-gmail";
const API = () => process.env.GMAIL_API_BASE ?? "https://gmail.googleapis.com";
const TOKEN_URL = () => process.env.GOOGLE_TOKEN_URL ?? "https://oauth2.googleapis.com/token";

export interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export async function loadGmailCredentials(): Promise<GmailCredentials | null> {
  if (process.env.GMAIL_CREDENTIALS_JSON) return JSON.parse(process.env.GMAIL_CREDENTIALS_JSON) as GmailCredentials;
  try {
    const { stdout } = await exec("/usr/bin/security", ["find-generic-password", "-s", GMAIL_KEYCHAIN_SERVICE, "-a", os.userInfo().username, "-w"]);
    const parsed = JSON.parse(stdout.trim()) as GmailCredentials;
    return parsed.clientId && parsed.refreshToken ? parsed : null;
  } catch {
    return null;
  }
}

async function accessToken(c: GmailCredentials): Promise<string> {
  const res = await fetch(TOKEN_URL(), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Google refused the stored Gmail authorization (${body.error ?? res.status}). Run npm run gmail:connect again.`);
  return body.access_token;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

function decode(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

/** The first text/plain part, else text/html stripped of tags. */
export function extractBody(part: GmailPart): string {
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (p: GmailPart) => {
    if (p.mimeType === "text/plain" && p.body?.data) plain.push(decode(p.body.data));
    else if (p.mimeType === "text/html" && p.body?.data) html.push(decode(p.body.data));
    for (const child of p.parts ?? []) walk(child);
  };
  walk(part);
  if (plain.length) return plain.join("\n").trim();
  return html.join("\n").replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

export async function syncGmail(query: string, maxMessages: number, signal?: AbortSignal): Promise<EmailSyncOutput> {
  const creds = await loadGmailCredentials();
  if (!creds) return { connected: false, note: "Gmail is not connected. Run npm run gmail:connect on the Mac (needs your own Google OAuth client).", messages: [] };
  const token = await accessToken(creds);
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${API()}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]) });
    if (!res.ok) throw new Error(`Gmail API ${res.status} on ${path.split("?")[0]}`);
    return (await res.json()) as T;
  };
  const list = await get<{ messages?: { id: string; threadId: string }[] }>(`/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${maxMessages}`);
  const messages: EmailMessage[] = [];
  for (const ref of list.messages ?? []) {
    const m = await get<{ id: string; threadId: string; internalDate: string; payload: GmailPart & { headers?: { name: string; value: string }[] } }>(`/gmail/v1/users/me/messages/${ref.id}?format=full`);
    const header = (name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? null;
    messages.push({
      externalId: `gmail:${m.id}`,
      threadId: `gmail:${m.threadId}`,
      from: header("from"),
      to: header("to"),
      subject: header("subject"),
      body: extractBody(m.payload).slice(0, 50_000),
      receivedAt: new Date(Number(m.internalDate)).toISOString(),
    });
  }
  return { connected: true, note: `Read ${messages.length} matching message(s).`, messages };
}
