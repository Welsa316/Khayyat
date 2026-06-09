import { Router } from "express";
import { updateSettingsSchema } from "@khayyat/shared";
import { prisma } from "../db/client";
import { getProvider } from "../llm";
import { HttpError } from "../middleware/error";
import { validateBody } from "../middleware/validate";
import { getSettings, updateSettings } from "../services/settingsService";

export const systemRouter = Router();

systemRouter.get("/health", async (_req, res) => {
  let db = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
  } catch {
    db = false;
  }
  const llm = await getProvider();
  res.json({ server: true, db, ollama: await llm.isHealthy() });
});

systemRouter.get("/health/ollama", async (_req, res) => {
  const llm = await getProvider();
  res.json({ healthy: await llm.isHealthy() });
});

systemRouter.get("/models", async (_req, res) => {
  const llm = await getProvider();
  try {
    res.json({ models: await llm.listModels() });
  } catch {
    throw new HttpError(502, "Ollama is unreachable — is it running?");
  }
});

systemRouter.get("/settings", async (_req, res) => {
  res.json(await getSettings());
});

systemRouter.put("/settings", validateBody(updateSettingsSchema), async (req, res) => {
  res.json(await updateSettings(req.body));
});
