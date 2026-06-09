import { Router } from "express";
import { createAnswerSchema } from "@khayyat/shared";
import { validateBody } from "../middleware/validate";
import { createAnswer, listAnswers } from "../services/answerService";

export const answersRouter = Router();

answersRouter.get("/", async (_req, res) => {
  res.json(await listAnswers());
});

answersRouter.post("/", validateBody(createAnswerSchema), async (req, res) => {
  res.status(201).json(await createAnswer(req.body));
});
