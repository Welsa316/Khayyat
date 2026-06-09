import cors from "cors";
import express from "express";
import { env } from "./env";
import { errorHandler } from "./middleware/error";
import { systemRouter } from "./routes/system";

export function createApp() {
  const app = express();

  app.use(cors({ origin: env.clientOrigin }));
  app.use(express.json({ limit: "2mb" }));

  app.use("/api", systemRouter);

  app.use(errorHandler);
  return app;
}
