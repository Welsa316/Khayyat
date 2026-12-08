import { createHash, randomBytes } from "node:crypto";
import type { Db } from "@ra/database";
import type { NextFunction, Request, Response } from "express";

export function hashWorkerToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** 256-bit random token, shown once at registration; only its hash is stored. */
export function generateWorkerToken(): string {
  return `raw_${randomBytes(32).toString("base64url")}`;
}

export interface WorkerIdentity {
  id: string;
  name: string;
}

declare module "express-serve-static-core" {
  interface Request {
    worker?: WorkerIdentity;
  }
}

export function requireWorker(db: Db) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) {
      res.status(401).json({ error: "Worker token required." });
      return;
    }
    const { rows } = await db.query<WorkerIdentity>(
      `SELECT id, name FROM workers WHERE token_hash = $1 AND revoked_at IS NULL AND executor_type = 'claude_code_worker'`,
      [hashWorkerToken(token)],
    );
    if (!rows[0]) {
      res.status(401).json({ error: "Unknown or revoked worker token." });
      return;
    }
    req.worker = rows[0];
    next();
  };
}
