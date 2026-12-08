import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { getFlags, type Db, type Queryable } from "@ra/database";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import { AccessDeniedError, InvalidClientMetadataError, InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { NextFunction, Request, Response } from "express";

// Single-owner OAuth 2.1 authorization server for the MCP endpoint.
// - Dynamic client registration, limited to the redirect URIs Claude,
//   ChatGPT and local MCP clients actually use.
// - Every authorization waits for Walid's approval on the dashboard, where he
//   also chooses which task kinds the new executor may run.
// - Client secrets, codes and tokens are stored only as SHA-256 hashes.
// - Refresh tokens rotate; presenting a rotated one revokes its family.
// - Access tokens are bound to the MCP resource URL (RFC 8707 audience).

export const SCOPES = ["agency.read", "agency.tasks", "agency.propose"] as const;
export type Scope = (typeof SCOPES)[number];
export const ACCESS_TTL_SECONDS = 3600;
export const REFRESH_TTL_DAYS = 30;
const CODE_TTL_SECONDS = 300;
const REQUEST_TTL_MINUTES = 15;

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");

/** Redirect URIs a client may register: Claude, ChatGPT, and loopback for local clients. */
export function isAllowedRedirectUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:") return false;
  if (u.host === "claude.ai") return u.pathname === "/api/mcp/auth_callback";
  if (u.host === "chatgpt.com") return u.pathname === "/connector_platform_oauth_redirect" || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(u.pathname);
  return false;
}

interface ClientRow {
  client_id: string;
  client_secret_hash: string | null;
  client_name: string;
  redirect_uris: string[];
  metadata: Record<string, unknown>;
  worker_id: string | null;
}

class ClientsStore implements OAuthRegisteredClientsStore {
  constructor(private db: Db) {}

  async getClient(clientId: string): Promise<OAuthClientInformationFull | undefined> {
    const row = (await this.db.query<ClientRow>(`SELECT * FROM oauth_clients WHERE client_id = $1 AND revoked_at IS NULL`, [clientId])).rows[0];
    if (!row) return undefined;
    // The secret is checked against its hash by verifyClientSecret before the
    // SDK's handlers run, so it is never handed back in plain text here.
    return { ...(row.metadata as object), client_id: row.client_id, client_name: row.client_name, redirect_uris: row.redirect_uris } as OAuthClientInformationFull;
  }

  async registerClient(client: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at">): Promise<OAuthClientInformationFull> {
    const uris = client.redirect_uris.map(String);
    if (!uris.length || !uris.every(isAllowedRedirectUri)) {
      throw new InvalidClientMetadataError("Only Claude, ChatGPT and loopback redirect URIs can be registered with this server.");
    }
    const count = (await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM oauth_clients WHERE created_at > now() - interval '1 day'`)).rows[0]!.n;
    if (count >= 20) throw new InvalidClientMetadataError("Too many client registrations today.");
    const clientId = `mcp_${randomUUID()}`;
    const name = (client.client_name ?? "MCP client").slice(0, 100);
    const { client_secret, client_secret_expires_at: _e, ...metadata } = client as OAuthClientInformationFull;
    await this.db.query(
      `INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, metadata) VALUES ($1, $2, $3, $4, $5)`,
      [clientId, client_secret ? sha256(client_secret) : null, name, uris, JSON.stringify({ ...metadata, redirect_uris: undefined })],
    );
    return { ...(client as OAuthClientInformationFull), client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_secret_expires_at: 0 };
  }
}

/**
 * Express middleware for /token and /revoke: if the client registered with a
 * secret, the presented secret must match its hash (body or Basic header).
 */
export function verifyClientSecret(db: Db) {
  return async (req: Request, res: Response, next: NextFunction) => {
    let clientId = typeof req.body?.client_id === "string" ? req.body.client_id : null;
    let secret = typeof req.body?.client_secret === "string" ? req.body.client_secret : null;
    const header = req.headers.authorization ?? "";
    if (header.startsWith("Basic ")) {
      const [id, pw] = Buffer.from(header.slice(6), "base64").toString("utf8").split(":");
      clientId = clientId ?? decodeURIComponent(id ?? "");
      secret = secret ?? decodeURIComponent(pw ?? "");
      req.body = { ...(req.body ?? {}), client_id: clientId };
    }
    if (!clientId) return next();
    const row = (await db.query<{ client_secret_hash: string | null }>(`SELECT client_secret_hash FROM oauth_clients WHERE client_id = $1 AND revoked_at IS NULL`, [clientId])).rows[0];
    if (row?.client_secret_hash) {
      const ok = secret != null && timingSafeEqual(Buffer.from(sha256(secret)), Buffer.from(row.client_secret_hash));
      if (!ok) {
        res.status(401).json({ error: "invalid_client", error_description: "Invalid client credentials" });
        return;
      }
    }
    if (req.body && "client_secret" in req.body) delete req.body.client_secret;
    next();
  };
}

export class AgencyOAuthProvider implements OAuthServerProvider {
  readonly clientsStore: ClientsStore;

  constructor(private db: Db, private resource: URL) {
    this.clientsStore = new ClientsStore(db);
  }

  /** Park the request and send the browser to the dashboard's approval page. */
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (!(await getFlags(this.db)).mcp_enabled) {
      const url = new URL(params.redirectUri);
      url.searchParams.set("error", "access_denied");
      url.searchParams.set("error_description", "Remote agent access is turned off in the dashboard.");
      if (params.state) url.searchParams.set("state", params.state);
      res.redirect(url.toString());
      return;
    }
    if (params.resource && params.resource.href.replace(/\/$/, "") !== this.resource.href.replace(/\/$/, "")) {
      throw new AccessDeniedError("This server only issues tokens for its own MCP endpoint.");
    }
    const scopes = (params.scopes?.length ? params.scopes : [...SCOPES]).filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO oauth_requests (client_id, redirect_uri, code_challenge, scopes, resource, state, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(mins => $7)) RETURNING id`,
      [client.client_id, params.redirectUri, params.codeChallenge, scopes.length ? scopes : [...SCOPES], this.resource.href, params.state ?? null, REQUEST_TTL_MINUTES],
    );
    res.redirect(`/connect/${rows[0]!.id}`);
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    const row = (await this.db.query<{ code_challenge: string; client_id: string }>(
      `SELECT code_challenge, client_id FROM oauth_codes WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()`, [sha256(code)],
    )).rows[0];
    if (!row || row.client_id !== client.client_id) throw new InvalidGrantError("Invalid or expired authorization code.");
    return row.code_challenge;
  }

  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string, resource?: URL): Promise<OAuthTokens> {
    // Single use, enforced atomically.
    const row = (await this.db.query<{ client_id: string; redirect_uri: string; scopes: string[]; resource: string | null }>(
      `UPDATE oauth_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING client_id, redirect_uri, scopes, resource`, [sha256(code)],
    )).rows[0];
    if (!row || row.client_id !== client.client_id) throw new InvalidGrantError("Invalid or expired authorization code.");
    if (redirectUri && redirectUri !== row.redirect_uri) throw new InvalidGrantError("redirect_uri does not match the authorization request.");
    if (resource && row.resource && resource.href.replace(/\/$/, "") !== row.resource.replace(/\/$/, "")) throw new InvalidGrantError("resource does not match.");
    return this.issue(client.client_id, row.scopes, row.resource, randomUUID());
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[]): Promise<OAuthTokens> {
    const hash = sha256(refreshToken);
    const row = (await this.db.query<{ client_id: string; scopes: string[]; resource: string | null; family_id: string; revoked_at: Date | null; replaced_by: string | null; expired: boolean }>(
      `SELECT client_id, scopes, resource, family_id, revoked_at, replaced_by, expires_at <= now() AS expired
         FROM oauth_tokens WHERE token_hash = $1 AND kind = 'refresh'`, [hash],
    )).rows[0];
    if (!row || row.client_id !== client.client_id || row.expired) throw new InvalidGrantError("Invalid refresh token.");
    if (row.revoked_at || row.replaced_by) {
      // A rotated token came back: assume it leaked and end the whole grant.
      await this.db.query(`UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1`, [row.family_id]);
      throw new InvalidGrantError("Refresh token was already used; access revoked. Reconnect the connector.");
    }
    const granted = scopes?.length ? row.scopes.filter((s) => scopes.includes(s)) : row.scopes;
    const tokens = await this.issue(client.client_id, granted, row.resource, row.family_id);
    await this.db.query(`UPDATE oauth_tokens SET replaced_by = $2 WHERE token_hash = $1`, [hash, sha256(tokens.refresh_token!)]);
    return tokens;
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const row = (await this.db.query<{ client_id: string; scopes: string[]; resource: string | null; expires_at: Date; worker_id: string | null }>(
      `SELECT t.client_id, t.scopes, t.resource, t.expires_at, c.worker_id
         FROM oauth_tokens t JOIN oauth_clients c ON c.client_id = t.client_id
        WHERE t.token_hash = $1 AND t.kind = 'access' AND t.revoked_at IS NULL AND t.expires_at > now() AND c.revoked_at IS NULL`,
      [sha256(token)],
    )).rows[0];
    if (!row) throw new InvalidTokenError("Invalid or expired token.");
    if (!(await getFlags(this.db)).mcp_enabled) throw new InvalidTokenError("Remote agent access is turned off.");
    return {
      token,
      clientId: row.client_id,
      scopes: row.scopes,
      expiresAt: Math.floor(row.expires_at.getTime() / 1000),
      resource: row.resource ? new URL(row.resource) : undefined,
      extra: { workerId: row.worker_id },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    await this.db.query(
      `UPDATE oauth_tokens SET revoked_at = now() WHERE client_id = $2 AND revoked_at IS NULL
         AND family_id = (SELECT family_id FROM oauth_tokens WHERE token_hash = $1)`,
      [sha256(request.token), client.client_id],
    );
  }

  private async issue(clientId: string, scopes: string[], resource: string | null, familyId: string): Promise<OAuthTokens> {
    const access = newSecret();
    const refresh = newSecret();
    await this.db.query(
      `INSERT INTO oauth_tokens (token_hash, kind, client_id, scopes, resource, expires_at, family_id) VALUES
         ($1, 'access', $3, $4, $5, now() + make_interval(secs => $6), $7),
         ($2, 'refresh', $3, $4, $5, now() + make_interval(days => $8), $7)`,
      [sha256(access), sha256(refresh), clientId, scopes, resource, ACCESS_TTL_SECONDS, familyId, REFRESH_TTL_DAYS],
    );
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_SECONDS, refresh_token: refresh, scope: scopes.join(" ") };
  }
}

/** Issue a code for an approved request; returns the client redirect URL. */
export async function issueCodeForRequest(db: Queryable, requestId: string, issuer: string): Promise<string> {
  const req = (await db.query<{ client_id: string; redirect_uri: string; code_challenge: string; scopes: string[]; resource: string | null; state: string | null }>(
    `UPDATE oauth_requests SET decided_at = now() WHERE id = $1 AND decided_at IS NULL AND expires_at > now()
     RETURNING client_id, redirect_uri, code_challenge, scopes, resource, state`, [requestId],
  )).rows[0];
  if (!req) throw Object.assign(new Error("This connection request has expired or was already answered."), { status: 410 });
  const code = newSecret();
  await db.query(
    `INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scopes, resource, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))`,
    [sha256(code), req.client_id, req.redirect_uri, req.code_challenge, req.scopes, req.resource, CODE_TTL_SECONDS],
  );
  const url = new URL(req.redirect_uri);
  url.searchParams.set("code", code);
  if (req.state) url.searchParams.set("state", req.state);
  url.searchParams.set("iss", issuer);
  return url.toString();
}

export async function denyRequest(db: Queryable, requestId: string): Promise<string> {
  const req = (await db.query<{ redirect_uri: string; state: string | null }>(
    `UPDATE oauth_requests SET decided_at = now() WHERE id = $1 AND decided_at IS NULL RETURNING redirect_uri, state`, [requestId],
  )).rows[0];
  if (!req) throw Object.assign(new Error("This connection request has expired or was already answered."), { status: 410 });
  const url = new URL(req.redirect_uri);
  url.searchParams.set("error", "access_denied");
  if (req.state) url.searchParams.set("state", req.state);
  return url.toString();
}
