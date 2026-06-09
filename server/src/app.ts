import cors from "cors";
import express from "express";
import { env } from "./env";
import { errorHandler } from "./middleware/error";
import { answersRouter } from "./routes/answers";
import { applicationsRouter } from "./routes/applications";
import { jobsRouter } from "./routes/jobs";
import { profilesRouter } from "./routes/profiles";
import { systemRouter } from "./routes/system";
import { tailorRouter } from "./routes/tailor";

export function createApp() {
  const app = express();

  app.use(cors({ origin: env.clientOrigin }));
  app.use(express.json({ limit: "2mb" }));

  app.use("/api", systemRouter);
  app.use("/api/profiles", profilesRouter);
  app.use("/api/jobs", jobsRouter);
  app.use("/api/applications", applicationsRouter);
  app.use("/api/answers", answersRouter);
  app.use("/api/tailor", tailorRouter);

  app.use(errorHandler);
  return app;
}
