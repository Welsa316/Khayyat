# Khayyat — project conventions

Local-first job application tool. Phase 1 is the resume tailoring engine only: a local
LLM (Ollama) re-emphasizes a candidate's real experience for a specific job. Browser
automation / autofill is Phase 2 and out of scope.

## Product rules (never change)

1. **Tailoring first, automation second.**
2. **A human reviews and submits every application.** No hands-off mass submission, ever.
3. **Privacy first.** PII never leaves the device. No telemetry, no analytics, no
   third-party network calls by default. No cloud LLM in Phase 1.
4. **The model never fabricates.** It re-emphasizes real experience from the profile.
   It must never invent skills, tools, employers, titles, dates, certifications, or
   metrics. Job requirements the candidate lacks are surfaced as gaps, not faked.
   This is a hard product and legal constraint.

## Stack (locked — flag before substituting)

- Monorepo with npm workspaces: `/client`, `/server`, `/shared`.
- Client: Vue 3 (Composition API, `<script setup>`), Vite, Tailwind CSS v4, Pinia,
  Vue Router, TypeScript.
- Server: Node 20+, Express 5, TypeScript, run via `tsx` (no emit build).
- ORM: Prisma + PostgreSQL (local via `docker-compose up -d`; migrations via
  `npm run db:migrate` from the repo root).
- LLM: Ollama over HTTP (`OLLAMA_BASE_URL`). Always behind the `LLMProvider`
  interface in `server/src/llm/provider.ts` — nothing outside `server/src/llm/`
  may import Ollama specifics. A future opt-in cloud provider must slot into the
  same interface.
- Validation: Zod. Schemas live in `/shared/src/schemas` and are reused by both
  client and server. The master profile is a JSON Resume object stored in a `Json`
  column and validated with `jsonResumeSchema`.
- Tests: Vitest (`npm test` from root). The LLM service is tested against a mocked
  Ollama; never require a live model in tests.

## Architecture conventions

- Routes are thin (`server/src/routes`); business logic lives in
  `server/src/services`; prompts in `server/src/llm/prompts.ts`.
- All LLM JSON output is validated with the shared Zod schemas before saving.
  On parse failure: retry once, then surface a clean error.
- Long generations stream to the client over SSE.
- Single local user in Phase 1 (seeded on startup); keep `userId` columns so
  multi-user and the Phase 2 extension stay easy.
- The `.env` lives at the repo root and is shared by the server and Prisma CLI.
- API-first: every feature is reachable through `/api/*` so the Phase 2 Manifest V3
  extension can consume the same endpoints.

## Hard-won implementation notes

- **SSE + Express:** detect client disconnect with `res.on("close")` guarded by
  `!res.writableEnded`. `req.on("close")` fires as soon as the request body is
  consumed and will abort generation instantly.
- **Tailored resumes are sanitized, not trusted** (`sanitizeTailoredResume` in
  `tailoringService.ts`): the model only contributes work-entry order and rewritten
  highlight bullets; all other fields are restored from the profile, fabricated
  entries are dropped, and bullets introducing numbers absent from the profile are
  discarded. Never bypass this when touching the resume part.
- **Small local models need explicit JSON shapes.** The import prompt embeds the
  exact JSON Resume field skeleton; without it models invent field names. Screening
  answers are generated one question per call as plain text — a combined JSON-array
  prompt degrades badly below ~7B.
- **LLM-facing Zod schemas are tolerant on purpose** (nullish arrays → `[]`,
  string locations → `{ address }`), but `importedResumeSchema` requires at least
  one real section so junk can't pass as an empty-but-valid resume.
- `generateJson()` logs raw model output on validation failure — keep that; it is
  the only way to debug shape drift across models.

## Code style

- TypeScript everywhere, strict mode. Small readable functions. No premature
  abstractions, no dead code.
- Commit in logical units with clear messages.

## Dev quickstart

```
npm install
docker compose up -d        # or use a local Postgres and adjust DATABASE_URL
npm run db:migrate
npm run dev                 # server :3000 + client :5173
```
