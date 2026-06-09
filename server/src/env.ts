import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// The single .env lives at the repo root so Prisma CLI and the server share it.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
dotenv.config({ path: path.join(repoRoot, ".env") });

export const env = {
  port: Number(process.env.PORT ?? 3000),
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
  defaultModel: process.env.DEFAULT_MODEL ?? "qwen2.5:14b",
  clientOrigin: process.env.CLIENT_ORIGIN ?? "http://localhost:5173",
};
