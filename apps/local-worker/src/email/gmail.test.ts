import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { extractBody, syncGmail } from "./gmail.js";

// A local stand-in for Google's token endpoint and the Gmail API, so the
// reader is exercised end to end without touching a real mailbox. It records
// every request, which is how the test proves the reader only ever reads.

const b64 = (s: string) => Buffer.from(s).toString("base64url");
let server: Server;
let requests: { method: string; path: string; auth: string | null }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push({ method: req.method ?? "", path: req.url ?? "", auth: req.headers.authorization ?? null });
    const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url === "/token") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        if (form.get("refresh_token") !== "good-refresh") return json(400, { error: "invalid_grant" });
        json(200, { access_token: "access-1", expires_in: 3600 });
      });
      return;
    }
    if (req.headers.authorization !== "Bearer access-1") return json(401, { error: "unauthorized" });
    if (req.url?.startsWith("/gmail/v1/users/me/messages?")) return json(200, { messages: [{ id: "m1", threadId: "t1" }] });
    if (req.url === "/gmail/v1/users/me/messages/m1?format=full") {
      return json(200, {
        id: "m1", threadId: "t1", internalDate: String(Date.parse("2026-11-12T15:00:00Z")),
        payload: {
          mimeType: "multipart/alternative",
          headers: [{ name: "From", value: "Acme Talent <talent@acme.test>" }, { name: "Subject", value: "Interview" }, { name: "To", value: "me@example.test" }],
          parts: [{ mimeType: "text/html", body: { data: b64("<p>HTML version</p>") } }, { mimeType: "text/plain", body: { data: b64("Plain version: can you talk Tuesday?") } }],
        },
      });
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.GMAIL_API_BASE = base;
  process.env.GOOGLE_TOKEN_URL = `${base}/token`;
});
afterAll(() => {
  server.close();
  delete process.env.GMAIL_API_BASE;
  delete process.env.GOOGLE_TOKEN_URL;
  delete process.env.GMAIL_CREDENTIALS_JSON;
});
beforeEach(() => {
  requests = [];
});

describe("Gmail reader", () => {
  it("reads matching messages with the narrow query, and only ever reads", async () => {
    process.env.GMAIL_CREDENTIALS_JSON = JSON.stringify({ clientId: "c", clientSecret: "s", refreshToken: "good-refresh" });
    const out = await syncGmail("newer_than:3d from:acme.test", 25);
    expect(out.connected).toBe(true);
    expect(out.messages).toEqual([
      { externalId: "gmail:m1", threadId: "gmail:t1", from: "Acme Talent <talent@acme.test>", to: "me@example.test", subject: "Interview", body: "Plain version: can you talk Tuesday?", receivedAt: "2026-11-12T15:00:00.000Z" },
    ]);
    const gmailCalls = requests.filter((r) => r.path.startsWith("/gmail/"));
    expect(gmailCalls.every((r) => r.method === "GET")).toBe(true);
    expect(gmailCalls[0]!.path).toContain(`q=${encodeURIComponent("newer_than:3d from:acme.test")}`);
    expect(gmailCalls[0]!.path).toContain("maxResults=25");
  });

  it("fails loudly when Google refuses the stored authorization", async () => {
    process.env.GMAIL_CREDENTIALS_JSON = JSON.stringify({ clientId: "c", clientSecret: "s", refreshToken: "revoked" });
    await expect(syncGmail("x", 5)).rejects.toThrow(/gmail:connect/);
  });

  it("falls back to tag-stripped HTML when there is no plain part", () => {
    expect(extractBody({ mimeType: "text/html", body: { data: b64("<style>p{}</style><p>Hello&nbsp;<b>there</b></p>") } })).toBe("Hello there");
  });
});
