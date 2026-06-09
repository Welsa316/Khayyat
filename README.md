# Khayyat

Local-first resume tailoring engine. A local LLM (via [Ollama](https://ollama.com))
rewrites and re-emphasizes your **real** experience to fit a specific job — it never
invents anything. All profile and resume data stays on your machine: no cloud APIs,
no telemetry, no third-party calls.

## Prerequisites

- **Node 20+** and npm 10+
- **Docker** — for the local PostgreSQL (`docker compose up -d`). Alternatively run
  your own Postgres and point `DATABASE_URL` at it.
- **Ollama** installed and running (`ollama serve`, or the desktop app)
- Seed models:

  ```sh
  ollama pull qwen2.5:14b    # default — best quality for ~9 GB VRAM
  ollama pull llama3.1:8b    # light — 8 GB machines
  ollama pull gemma2:9b      # prose — most natural cover-letter voice
  ```

## Setup

```sh
cp .env.example .env        # adjust if needed
npm install
docker compose up -d        # Postgres on localhost:5433
npm run db:migrate          # apply Prisma migrations
npm run dev                 # server on :3000, client on :5173
```

Open http://localhost:5173 — the dashboard shows live status for the API server,
PostgreSQL, and Ollama.

## Workspace layout

```
client/   Vue 3 + Vite + Tailwind + Pinia
server/   Express + TypeScript + Prisma (LLM behind server/src/llm/provider.ts)
shared/   Zod schemas + types used by both sides
```

## Scripts (repo root)

| Command              | What it does                       |
| -------------------- | ---------------------------------- |
| `npm run dev`        | server + client with live reload   |
| `npm run db:up`      | start Postgres via Docker          |
| `npm run db:migrate` | apply Prisma migrations            |
| `npm run typecheck`  | TypeScript across all workspaces   |
| `npm test`           | Vitest (LLM mocked, no model runs) |
