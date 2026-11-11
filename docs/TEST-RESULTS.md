# Test results — Phase 1

Recorded 2026-11-11. "Verified" means executed and observed; nothing below is
claimed from reasoning alone.

## Summary

| Requirement (brief §10) | Status | Evidence |
| --- | --- | --- |
| Run database migrations | **Verified** | 001–003 applied locally, on the test DB (fresh per test file) and on Railway Postgres at boot (`/api/system` lists all three) |
| Railway API and database connectivity | **Verified** | `https://api-production-ced9d96f.up.railway.app/api/health` → `{"ok":true}`; dashboard 200; protected routes 401 without a session/token; HSTS + CSP present |
| Local worker authentication | **Verified** | `walid-mac` registered; launchd worker reads its token from the Keychain and heartbeats to production (System page: online) |
| Execute at least one real Claude agent | **Pending — blocked** | The Claude CLI on this Mac is not logged in (`claude auth status` → `loggedIn: false`, also outside the sandbox). Needs Walid to authenticate; see "Remaining" |
| Verify model selection | **Pending — blocked** | Same blocker. Additionally, the `fable` alias needs Claude Code ≥ 2.1.321 (installed: 2.1.316) per the model-config docs |
| Structured output validation | **Verified (fake CLI) / pending (real)** | `runClaude` against a fake `claude` binary: schema output accepted, missing output → `invalid_output`, wrong shape rejected by Zod re-validation |
| Duplicate-job prevention | **Verified** | Integration tests (same posting re-ingested; same req on two sources → one job, two postings; employer-name normalization) + live: repeated production fetches updated existing jobs instead of duplicating |
| Duplicate-application prevention | **Verified** | DB-level tests: same job rejected; same employer + title under a different location rejected; allowed after withdrawal. Mutation-checked |
| Failed-task recovery | **Verified** | Tests: backoff retries → permanent failure + human action; usage-limit deferral refunds the attempt and pauses only agent work; stale lease token rejected with rollback |
| Worker restart behavior | **Verified live** | launchd `kickstart -k` mid-discovery: SIGTERM released both in-flight tasks, worker back in 0.4 s. This exposed a real bug (released tasks unclaimable — see below), fixed and re-verified in production: both tasks re-claimed and succeeded. `kill -9`: launchd restarted the worker in ~2 s |
| Backend and frontend builds | **Verified** | `npm run build` locally and in Railway's builder; `npm run typecheck` (tsc + vue-tsc) clean |
| End-to-end demonstration | **Partially verified** | Steps 1, 2, 4 run in production (scheduler/manual run → worker claims → 42 public boards → 3,558 postings → validated and stored). Steps 3, 5, 6, 7 (recruiter agent, eligibility agent, shortlist, report) are queued and waiting on Claude authentication |

## Automated tests — 56 passing

```
npm test   →   Test Files 6 passed · Tests 56 passed
```

| Suite | Covers |
| --- | --- |
| `packages/database/src/queue.test.ts` (13) | idempotent task creation; concurrent claims never double-lease; global and per-agent concurrency; daily run limits; dependency gating; stale lease token + transactional rollback; usage-limit deferral; retry → permanent failure; expired-lease recovery; restarted-worker lease hand-back; graceful release; **release → re-claim** and **usage limit → resume** regressions |
| `packages/database/src/ingest.test.ts` (8) | listing and cross-source dedupe; closed-req detection; filtered jobs; three duplicate-application cases |
| `packages/job-scoring/src/scoring.test.ts` (13) | category specificity; whole-word matching; local routing; seniority/role-scope/skip-list/class-year/non-US rejects; staleness; pay floors; guard rails (hard disqualifier, interaction load, medical-gated pay, part-time medical, relocation floors, shortlist rule) |
| `packages/agent-runtime/src/claude-cli.test.ts` (13) | structured output and metadata; **ANTHROPIC_API_KEY never reaches the child**; flag set (`--safe-mode`, `--json-schema`, …); run killed when it reports a paid API key; usage-limit classification with reset time; invalid output; timeout kill; missing binary; Zod re-validation; reset-time parsing |
| `packages/document-engine/src/truth-file.test.ts` (6) | profile, project ownership/status/claims, whole-section collaborative project, skill support levels, standing answers |
| `apps/api/src/orchestrator/workflow.test.ts` (3) | full discovery → triage → evaluation → report run with idempotent fan-out; guards overriding a model verdict that breaks the pay floor; schedule fires exactly once |

### Mutation checks (tests proven to fail when the protection is removed)

| Protection removed | Result |
| --- | --- |
| Duplicate-application partial unique index | test failed |
| Environment whitelist (child inherits `ANTHROPIC_API_KEY`) | test failed |
| Auth-source refusal | test failed |
| Lease-token check on completion | test failed |
| Attempt refund on usage limit | test failed |
| (Regression) execution-key fix, before it existed | both new tests failed with the production error |

## Bug found in production testing

**Released or rate-limited tasks became unclaimable.** Releasing a task (worker
shutdown) or deferring it (usage limit) refunds its attempt, so the next claim
reused the attempt number and hit `UNIQUE (task_id, attempt)` on
`task_executions`; the claim rolled back every time. Found by the live launchd
restart test (500 on claim in the worker log). Fixed in
`migrations/003_execution_sequence.sql` + `queue.ts`; regression tests added
first and seen failing; fix deployed and the stuck production tasks completed.

## Dashboard verification

In a real browser against the local API serving the built dashboard (same build
deployed to Railway): sign-in redirect and session; all 11 routes render real
data with no console errors; light and dark themes (DOM-confirmed); 375 px phone
layout with a labeled bottom bar and drawer, zero horizontal overflow; 1024 px
desktop with no overflow after fitting the discovery table; CSP blocks framing
(`frame-ancestors 'none'` observed).

## Independent audit

Walid's standing preference is to delegate audits to Codex. Codex could not run:
the ChatGPT-account login rejects `gpt-5.5` and `gpt-5.4`, and the account's
default model (`gpt-6-astra`) requires a newer Codex CLI than the installed
0.144.4. The audit was done natively by an independent reviewer instead; results
and fixes are recorded in the commit history.

## Remaining (needs Walid)

1. Authenticate Claude on the Mac (`claude setup-token` → `npm run worker:token`,
   or `claude` → `/login`). The queued triage tasks then run automatically.
2. Optionally update the Claude CLI (`claude update`) so the `fable` alias for
   the Chief of Staff resolves; until then its report falls back to Opus only if
   that fallback is verified — otherwise switch its model on the Team page.
