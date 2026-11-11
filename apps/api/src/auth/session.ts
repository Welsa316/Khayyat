import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

// Stateless signed session cookie for the single dashboard user.
export const SESSION_COOKIE = "ra_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function issueSession(res: Response, secret: string, secure: boolean): void {
  const payload = Buffer.from(JSON.stringify({ sub: "owner", exp: Date.now() + SESSION_TTL_MS })).toString("base64url");
  res.cookie(SESSION_COOKIE, `${payload}.${sign(payload, secret)}`, {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSession(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure, sameSite: "strict", path: "/" });
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function hasValidSession(req: Request, secret: string): boolean {
  const raw = readCookie(req, SESSION_COOKIE);
  if (!raw) return false;
  const [payload, signature] = raw.split(".");
  if (!payload || !signature) return false;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { exp: number };
    return typeof data.exp === "number" && data.exp > Date.now();
  } catch {
    return false;
  }
}

/**
 * Dashboard auth + CSRF defense: SameSite=Strict cookie, and every mutating
 * request must be JSON from this origin (a cross-site form cannot send JSON
 * without a CORS preflight, which this API never grants).
 */
export function requireUser(secret: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!hasValidSession(req, secret)) {
      res.status(401).json({ error: "Sign in required." });
      return;
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) {
        res.status(403).json({ error: "Cross-origin request refused." });
        return;
      }
      if (!req.is("application/json")) {
        res.status(415).json({ error: "Mutating requests must be application/json." });
        return;
      }
    }
    next();
  };
}

/** In-memory brute-force limiter for the login route (single instance). */
export function loginLimiter(maxFailures = 5, windowMs = 15 * 60 * 1000) {
  const failures = new Map<string, { count: number; first: number }>();
  return {
    blocked(ip: string): boolean {
      const entry = failures.get(ip);
      if (!entry) return false;
      if (Date.now() - entry.first > windowMs) {
        failures.delete(ip);
        return false;
      }
      return entry.count >= maxFailures;
    },
    fail(ip: string) {
      const entry = failures.get(ip);
      if (!entry || Date.now() - entry.first > windowMs) failures.set(ip, { count: 1, first: Date.now() });
      else entry.count += 1;
    },
    reset(ip: string) {
      failures.delete(ip);
    },
  };
}
