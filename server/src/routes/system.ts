import { Router } from "express";
import { prisma } from "../db/client";
import { env } from "../env";

export const systemRouter = Router();

async function ollamaReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${env.ollamaBaseUrl}/api/tags`, {
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

systemRouter.get("/health", async (_req, res) => {
  let db = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
  } catch {
    db = false;
  }
  res.json({ server: true, db, ollama: await ollamaReachable() });
});

systemRouter.get("/health/ollama", async (_req, res) => {
  res.json({ healthy: await ollamaReachable() });
});
