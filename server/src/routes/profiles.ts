import { Router } from "express";
import { createProfileSchema, importProfileSchema, updateProfileSchema } from "@khayyat/shared";
import { param, validateBody } from "../middleware/validate";
import { importResumeFromText } from "../services/parsingService";
import { createProfile, getProfile, listProfiles, updateProfile } from "../services/profileService";

export const profilesRouter = Router();

profilesRouter.get("/", async (_req, res) => {
  res.json(await listProfiles());
});

profilesRouter.post("/", validateBody(createProfileSchema), async (req, res) => {
  res.status(201).json(await createProfile(req.body));
});

// Returns a JSON Resume draft for review — never auto-saves.
profilesRouter.post("/import", validateBody(importProfileSchema), async (req, res) => {
  res.json({ draft: await importResumeFromText(req.body.rawText) });
});

profilesRouter.get("/:id", async (req, res) => {
  res.json(await getProfile(param(req, "id")));
});

profilesRouter.put("/:id", validateBody(updateProfileSchema), async (req, res) => {
  res.json(await updateProfile(param(req, "id"), req.body));
});
