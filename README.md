# recruitment-agency

A personal, multi-agent recruitment platform. Every morning it discovers jobs on
public employer job boards, screens them against a verified Candidate Truth File,
and reports what is worth applying to. It never submits an application or
contacts anyone — Phase 1 finds, screens and reports.

- **Railway** — API + dashboard (one service) and PostgreSQL, the source of truth
  for all workflow state.
- **Mac worker** (launchd) — runs the Claude Code agents locally on the Claude Max
  subscription via `claude -p`; no paid API dependency.
- **Agents** — a deterministic Chief of Staff orchestrator (Sonnet writes the daily
  report), four category recruiters (Sonnet), an eligibility auditor (Opus), and six
  Phase 2 specialists defined but disabled.

| Doc | What it covers |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, daily workflow, orchestration, data model, deviations from the brief |
| [docs/SECURITY.md](docs/SECURITY.md) | Where every secret lives, paid-API protection, auth, compliance |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Setup, deploy, Claude authentication, worker install, runbook |
| [docs/TEST-RESULTS.md](docs/TEST-RESULTS.md) | What was verified, how, and what is still pending |
| [docs/EXISTING-WORKFLOWS.md](docs/EXISTING-WORKFLOWS.md) | Inspection of the previous Claude job-search tasks and what was reused |
| [docs/PHASE-2.md](docs/PHASE-2.md) | The production line: what it does, the rules it enforces, known limitations |
| [docs/PHASE-3.md](docs/PHASE-3.md) | Autonomy: rollout stages, authorized submission, email, interviews, follow-ups, weekly review, what runs unattended |
| [docs/PHASE-3-ROADMAP.md](docs/PHASE-3-ROADMAP.md) | Next phase, ordered by impact on actual submissions |

```sh
npm install
npm test            # 136 tests: local Postgres, a fake claude binary, headless Chrome
npm run typecheck
npm run build
```
