# Architecture

A personal multi-agent recruitment platform. Railway hosts the API, dashboard and
PostgreSQL; a worker on the Mac runs every Claude agent locally under the Claude
Max subscription. PostgreSQL is the single source of truth for every workflow
state.

```
                ┌──────────────────────── Railway ─────────────────────────┐
  Browser ──────▶  API service (Express)            PostgreSQL            │
  (dashboard,   │   • dashboard (static, same origin)  • candidate truth   │
   session      │   • /api/*  dashboard endpoints      • jobs, evaluations │
   cookie)      │   • /api/worker/*  bearer token  ◀──▶• tasks, leases     │
                │   • orchestrator loop (15 s tick)    • runs, reports     │
                └──────────────▲───────────────────────────────────────────┘
                               │ HTTPS: heartbeat · claim · extend · complete/fail
                ┌──────────────┴──────────── Mac (launchd) ────────────────┐
                │  local worker                                            │
                │   • discovery_fetch: public ATS APIs → canonical jobs     │
                │   • agent tasks: `claude -p --json-schema --safe-mode`    │
                │     (subscription login, stripped env, empty cwd)         │
                └──────────────────────────────────────────────────────────┘
```

## Repository layout

| Path | Role |
| --- | --- |
| `apps/api` | Express API, orchestrator (Chief of Staff as code), scheduler, dashboard host |
| `apps/dashboard` | Vue 3 + Vite + TypeScript + Tailwind dashboard |
| `apps/local-worker` | Mac worker: claims tasks, runs adapters and Claude agents, launchd-managed |
| `packages/database` | pg pool, SQL migration runner, queue (claim/lease/complete/fail/recover), ingestion |
| `packages/shared` | Zod contracts: canonical job, agent I/O, worker protocol, API types |
| `packages/agent-runtime` | `claude -p` subprocess runner, failure classification, Zod re-validation |
| `packages/job-scoring` | Deterministic pre-screen and evaluation guard rails |
| `packages/document-engine` | Truth-file parser, agent context builders |
| `agents/` | Twelve agent definitions (config, schemas, tools, permissions, prompts, evaluation criteria) |
| `migrations/` | Plain SQL migrations (applied on API boot behind an advisory lock) |
| `scripts/` | Candidate import, worker registration, Keychain helpers, launchd install |

## The daily workflow

A `daily_discovery` run moves through fixed stages. Each stage fans out only
when every task of the previous stage is terminal — dependency-driven, never
time-delay-driven.

1. **discovery** — one deterministic `discovery_fetch` task per 8 sources. The
   worker calls public Greenhouse / Lever / Ashby board APIs, normalizes every
   posting to the canonical format, and pre-screens it (category, role scope,
   seniority, class-year gates, US location, freshness, listed pay floors). No
   model is involved. The API dedupes on `(source, source_job_id)` and on a
   cross-source fingerprint (employer + title + location key), and marks
   listings absent from a successful fetch as closed.
2. **triage** — the top-scoring jobs awaiting triage (≤ 40 per run) are batched
   by category to the matching recruiter agent (Sonnet). Each extracts required /
   preferred qualifications, knockouts, benefits, remote scope, pay and
   interaction load, and advances or rejects with a reason.
3. **evaluation** — advanced jobs (≤ 10 per run) go to the Eligibility Auditor
   (Opus) with the verbatim Candidate Truth File and ATS rules. It classifies every
   requirement as a hard disqualifier, confirmed, transferable, preferred met/missing,
   gap, or missing information, with truth-file evidence. Deterministic guards then
   apply the configured floors (pay, medical-gated pay, part-time medical,
   relocation, interaction load) — the model's verdict can be downgraded, never
   upgraded. Qualified/stretch roles in tiers S–B are shortlisted.
4. **report** — the Chief of Staff (Sonnet) writes the morning report from
   metrics computed in SQL; the exact numbers it saw are stored with the report.

## The Chief of Staff

Coordination is deterministic code (`apps/api/src/orchestrator`), because none of
it needs judgment and all of it must be reliable:

- **Scheduling** — croner in `America/Chicago`; one run per due occurrence
  (idempotency key), no catch-up bursts, at most one running discovery run.
- **Delegation and dependencies** — the stage machine above, `task_dependencies`
  rows for every fan-out, claims refuse tasks with unfinished dependencies.
- **Concurrency and resource limits** — global concurrent leases, per-agent
  concurrency, per-agent daily run limits, per-run task budget (120), per-run
  triage/evaluation caps. Agents cannot create tasks, so they cannot spawn work or loop.
- **Failure detection** — leases with heartbeats; expired leases requeue and count
  as an attempt; a restarted worker hands back its leases immediately; retries
  with exponential backoff to `max_attempts`, then a human action; runs with no
  progress for 20 h are failed and their tasks cancelled.
- **Usage limits** — a `usage_limited` failure defers the task to the reported
  reset time *without consuming an attempt* and pauses that scope (all agents, or
  one model family) via `usage_blocks`. Deterministic discovery keeps running.
- **Prioritization** — claims order by priority; triage/evaluation select jobs by
  pre-screen score (local > US-remote > out-of-state, listed pay, freshness).
- **Daily report** — the only model call the Chief of Staff makes.

## Agent runtime

`packages/agent-runtime` spawns `claude -p` per task with:

- `--output-format stream-json --json-schema <schema>` for structured output,
  then Zod re-validation before anything is written;
- `--system-prompt` (the agent's own), `--tools` (usually none), `--max-turns`,
  `--permission-mode dontAsk --permission-prompts none`;
- `--safe-mode --strict-mcp-config --no-session-persistence --no-chrome` so user
  hooks, plugins, skills, CLAUDE.md and MCP servers never touch agent runs;
- a whitelisted environment (no `ANTHROPIC_*`), an empty temporary working
  directory, and a hard timeout that kills the process group;
- an auth-source check on the `init` event: anything other than the subscription
  aborts the run before it can bill the API.

Inputs stored on tasks are small references (category + job ids); the full agent
input is assembled at claim time, so agents always see the current truth file.

## Departments

The agency is organised into departments. Recruitment is the only active one.
Communications, project intelligence, engineering, business development and
client operations are declared but planned: each owns no task kinds and may
request no external action.

Each department declares, in `packages/shared/src/departments.ts`:
- the task kinds it owns;
- the external actions it may request, each gated as read-only within caps,
  draft only, or per-action approval;
- what it may never do.

`createTask` refuses work no active department owns. All departments share
the same database, queue, worker, approval queue and authorization log. See
`docs/PHASE-C-DESIGN.md`, section 3.

## Data model (summary)

Candidate truth (`candidates`, `candidate_source_documents` verbatim + sha256,
`projects`, `project_skills`, `skills`, `candidate_skills`, `education`,
`employment_history`, `candidate_attributes`), preferences (`job_categories`
with per-category floors, `location_preferences`, `employer_exclusions`), jobs
(`employers`, `discovery_sources`, `jobs`, `job_postings`, `job_requirements`,
`job_triage_decisions`, `job_evaluations`, `evaluation_findings`), documents and
applications (`document_versions`, `applications`, `application_events`,
`submission_evidence`), communications (`recruiter_contacts`, `communications`),
orchestration (`agent_configs`, `schedules`, `workers`, `workflow_runs`, `tasks`,
`task_dependencies`, `task_executions`, `usage_blocks`), and operations
(`human_actions`, `daily_reports`, `metric_snapshots`, `audit_log`,
`system_settings`). See `migrations/001_initial_schema.sql`.

Duplicate applications are refused by the database itself: `UNIQUE (candidate_id,
job_id)` plus a partial unique index on `(candidate_id, employer_id,
normalized_title)` for non-withdrawn applications, with employer and title copied
from the job by trigger.

## Deliberate deviations from the brief

- **Dashboard and API are one Railway service.** Two `*.up.railway.app` services
  are cross-site (the domain is on the public-suffix list), so the session cookie
  would be a third-party cookie that browsers block. Serving the dashboard from
  the API keeps the cookie first-party and the CSP strict.
- **Agent SDK not used.** Anthropic's Agent SDK documentation directs SDK products
  to API keys; the documented subscription route for a Node caller is the CLI as
  a subprocess (`claude -p`). No paid API dependency exists anywhere.
- **The Chief of Staff orchestrates in code**, using a model only for the daily
  report, per the brief's instruction not to spend subscription usage on work
  deterministic code can do. The brief asked for Fable; it runs on Sonnet
  because Anthropic documents that Fable usage can bill to usage credits on some
  plans, and this system must never incur a charge. Fable remains selectable on
  the Team page.
