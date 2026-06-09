# Khayyat

Local-first resume tailoring engine. A local LLM (via [Ollama](https://ollama.com))
rewrites and re-emphasizes your **real** experience to fit a specific job — it never
invents anything. All profile and resume data stays on your machine: no cloud APIs,
no telemetry, no third-party calls.

**Khayyat** (خيّاط) is Arabic for *tailor*.

## What it does

- **Master profiles** — your experience as a [JSON Resume](https://jsonresume.org)
  object, built field by field or imported from pasted resume text (the local model
  structures it; you review before anything is saved).
- **Job intake** — paste a posting, get structured requirements, skills, and keywords.
- **Tailoring workspace** — pick a profile and a job, hit Generate, and watch a
  tailored resume, cover letter, screening answers, and a keyword match report stream
  in live. Every output is editable, every section can be regenerated on its own.
- **Application tracker** — each generation is saved with its match score, the model
  used, and a status you control: draft → ready → applied → archived.

### The no-fabrication guarantee

The system prompt forbids inventing facts, and the tailored resume is additionally
**sanitized mechanically**: the model only ever contributes the *order* of work
entries and rewritten highlight bullets. Employers, titles, dates, skills, and
education are restored verbatim from your profile, fabricated entries are dropped,
and any rewritten bullet that introduces a number not present anywhere in your
profile is discarded. Cover letters and answers are free text — review them before
sending, which you should do anyway: **you submit every application yourself.**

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

  On 24 GB GPUs, `qwen2.5:32b` gets near-cloud quality. Smaller models (3B and
  below) work for smoke testing but fabricate more and follow structure worse —
  the guardrails catch the worst of it, but review carefully.

## Setup

```sh
cp .env.example .env        # adjust if needed
npm install
docker compose up -d        # Postgres on localhost:5433
npm run db:migrate          # apply Prisma migrations
npm run dev                 # server on :3000, client on :5173
```

Open http://localhost:5173 — the dashboard shows live status for the API server,
PostgreSQL, and Ollama, and walks you through first-run setup.

### Verify the LLM pipeline

```sh
npm run smoke:llm -w server          # round-trips a prompt, prints streamed chunks
```

## Workspace layout

```
client/   Vue 3 + Vite + Tailwind v4 + Pinia
server/   Express 5 + TypeScript + Prisma (LLM behind server/src/llm/provider.ts)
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

## Troubleshooting

- **Ollama unreachable** — start it with `ollama serve` (or open the desktop app),
  then use Settings → Test connection. The base URL is configurable there too.
- **"The model returned invalid JSON twice"** — the selected model is too weak for
  structured output. Switch to a stronger model in Settings.
- **Generation is slow** — local inference is hardware-bound. Use `llama3.1:8b` on
  smaller machines, and keep an eye on the live token stream to see progress.

## Privacy

Everything runs on `localhost`: the client talks only to the local Express server,
the server talks only to local Postgres and local Ollama. There is no telemetry, no
analytics, and no cloud LLM. Phase 2 (assisted form-filling browser extension) will
consume this same local API — still with a human reviewing and submitting every
application.
