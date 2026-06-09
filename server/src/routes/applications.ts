import { Router } from "express";
import { applicationStatusSchema, updateApplicationSchema } from "@khayyat/shared";
import { param, validateBody } from "../middleware/validate";
import {
  getApplication,
  listApplications,
  updateApplication,
} from "../services/applicationService";

export const applicationsRouter = Router();

applicationsRouter.get("/", async (req, res) => {
  const status =
    typeof req.query.status === "string"
      ? applicationStatusSchema.parse(req.query.status)
      : undefined;
  res.json(await listApplications(status));
});

applicationsRouter.get("/:id", async (req, res) => {
  res.json(await getApplication(param(req, "id")));
});

applicationsRouter.put("/:id", validateBody(updateApplicationSchema), async (req, res) => {
  res.json(await updateApplication(param(req, "id"), req.body));
});
