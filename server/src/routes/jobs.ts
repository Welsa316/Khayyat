import { Router } from "express";
import { createJobSchema } from "@khayyat/shared";
import { param, validateBody } from "../middleware/validate";
import { createJob, getJob, listJobs } from "../services/jobService";
import { parseJobDescription } from "../services/parsingService";

export const jobsRouter = Router();

jobsRouter.get("/", async (_req, res) => {
  res.json(await listJobs());
});

jobsRouter.post("/", validateBody(createJobSchema), async (req, res) => {
  res.status(201).json(await createJob(req.body));
});

jobsRouter.get("/:id", async (req, res) => {
  res.json(await getJob(param(req, "id")));
});

jobsRouter.post("/:id/parse", async (req, res) => {
  res.json(await parseJobDescription(param(req, "id")));
});
