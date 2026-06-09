import { Router } from "express";
import { createProfileSchema, updateProfileSchema } from "@khayyat/shared";
import { param, validateBody } from "../middleware/validate";
import { createProfile, getProfile, listProfiles, updateProfile } from "../services/profileService";

export const profilesRouter = Router();

profilesRouter.get("/", async (_req, res) => {
  res.json(await listProfiles());
});

profilesRouter.post("/", validateBody(createProfileSchema), async (req, res) => {
  res.status(201).json(await createProfile(req.body));
});

profilesRouter.get("/:id", async (req, res) => {
  res.json(await getProfile(param(req, "id")));
});

profilesRouter.put("/:id", validateBody(updateProfileSchema), async (req, res) => {
  res.json(await updateProfile(param(req, "id"), req.body));
});
