# Test results — Phase 1

Recorded 2026-11-11. "Verified" means executed and observed; nothing below is
claimed from reasoning alone.

## Summary

| Requirement (brief §10) | Status | Evidence |
| --- | --- | --- |
| Run database migrations | **Verified** | 001–003 applied locally, on the test DB (fresh per test file) and on Railway Postgres at boot (`/api/system` lists all three) |
| Railway API and database connectivity | **Verified** | `https://api-production-ced9d96f.up.railway.app/api/health` → `{"ok":true}`; dashboard 200; protected routes 401 without a session/token; HSTS + CSP present |
| Local worker authentication | **Verified** | `walid-mac` registered; launchd worker reads its token from the Keychain and heartbeats to production (System page: online) |
| Execute at least one real Claude agent | **Verified in production** | Run `eb47f9ba`: 12 agent runs on the Mac worker, 12 succeeded, 0 retries |
| Verify model selection | **Verified** | Recruiters and Chief of Staff requested `sonnet` → `claude-sonnet-5-5`; Eligibility Auditor requested `opus` → `claude-opus-5-5` (model reported by each run's `init`/`result` events). Every run reported `apiKeySource: "none"` with the subscription OAuth token, i.e. no API key. `haiku` is used by no agent and was not exercised; `fable` deliberately unused (see SECURITY.md) |
| Structured output validation | **Verified (real CLI)** | All 12 real outputs passed `--json-schema` and Zod re-validation. The real CLI rejected the draft-2020-12 schemas Zod emits by default — found, fixed (draft-7, no `$schema`), all 12 agent schemas checked against the real CLI with a known-bad control (`npm run agents:verify-schemas`) |
| Duplicate-job prevention | **Verified** | Integration tests (same posting re-ingested; same req on two sources → one job, two postings; employer-name normalization) + live: repeated production fetches updated existing jobs instead of duplicating |
| Duplicate-application prevention | **Verified** | DB-level tests: same job rejected; same employer + title under a different location rejected; allowed after withdrawal. Mutation-checked |
| Failed-task recovery | **Verified** | Tests: backoff retries → permanent failure + human action; usage-limit deferral refunds the attempt and pauses only agent work; stale lease token rejected with rollback |
| Worker restart behavior | **Verified live** | launchd `kickstart -k` mid-discovery: SIGTERM released both in-flight tasks, worker back in 0.4 s. This exposed a real bug (released tasks unclaimable — see below), fixed and re-verified in production. `kill -9`: launchd restarted the worker in ~2 s |
| Backend and frontend builds | **Verified** | `npm run build` locally and in Railway's builder; `npm run typecheck` (tsc + vue-tsc) clean |
| End-to-end demonstration | **Verified in production** | See below |

## End-to-end run (production, 2026-11-11)

Workflow run `eb47f9ba-fce6-4873-a0e1-6567d18162c4`, status `succeeded`, stage `done`.

| Step | Observed |
| --- | --- |
| 1. Orchestrator starts the workflow | Manual run (same path as the 07:15 Central schedule); one running run enforced |
| 2. Worker claims tasks | `walid-mac` claimed 6 discovery tasks, then every agent task, max 2 concurrent |
| 3. Discovery | 42 public boards (41 OK; Instabase's Greenhouse board returned not found) → 3,558 postings → 955 new jobs in a category, 847 rejected by the deterministic pre-screen, 108 in scope |
| 4. Stored and validated | Postings and canonical jobs in Postgres; duplicates collapsed |
| 5. Recruiter agents (Sonnet) | 6 batches, 40 jobs triaged (run cap), 9 advanced with reasons; 68 wait for the next run |
| 6. Eligibility Auditor (Opus) | 5 batches, 9 jobs evaluated against the Candidate Truth File; deterministic guards applied |
| 7. Qualified jobs in the dashboard | Shortlist: Quora, Full Stack SWE New Grad (tier A, qualified, fit 85); Pariveda, Software Engineer II (B, qualified, 80); Veeva, Associate QA Engineer (B, stretch, 60). One "Needs you" item: verify Quora's eligible locations before applying |
| 8. Orchestrator summary | Chief of Staff report (Sonnet): every figure matched the SQL-computed metrics stored with it; led with the open action; named the Instabase failure and the triage backlog |
| 9. Everything recorded | 6 deterministic + 12 agent executions with model, auth source, tokens, duration; triage decisions; evaluations with guard adjustments; the report |

Agent phase: 07:47:02 → 07:53:05 UTC (6 minutes). Triage runs took 12–32 s, audits
22–74 s, the report 6 s.

The data was checked through the same authenticated API the dashboard renders
(`/api/workflow-runs/:id`, `/api/shortlist`, `/api/overview`,
`/api/human-actions`). The production dashboard itself was not opened in a
browser: signing in would mean typing the production password, which is left to
Walid. The dashboard build was verified in a real browser locally (below).

**Found by reading the real report:** it said "955 new jobs in scope" while the
Metrics page defines in scope as passed the pre-screen (108). The run metric
counted pre-screen rejects too. Fixed with a regression test that failed first;
reports from the next run on use the corrected figure. The stored 2026-11-11
report and snapshot keep the old number.

## Automated tests — 65 passing

```
npm test   →   Test Files 6 passed · Tests 65 passed
```

| Suite | Covers |
| --- | --- |
| `packages/database/src/queue.test.ts` (14) | idempotent task creation; concurrent claims never double-lease; global and per-agent concurrency; daily run limits (usage-limited attempts not counted); dependency gating; stale lease token + transactional rollback; usage-limit deferral; retry → permanent failure; expired-lease recovery; restarted-worker lease hand-back; graceful release; release → re-claim and usage limit → resume regressions |
| `packages/database/src/ingest.test.ts` (10) | listing and cross-source dedupe; closed-req detection; pay never merged column by column across postings; re-screen of untouched jobs; filtered jobs; three duplicate-application cases |
| `packages/job-scoring/src/scoring.test.ts` (13) | category specificity; whole-word matching; local routing; seniority/role-scope/skip-list/class-year/non-US rejects; staleness; pay floors; guard rails |
| `packages/agent-runtime/src/claude-cli.test.ts` (17) | structured output and metadata; `ANTHROPIC_API_KEY` never reaches the child; flag set; run killed on a paid API key; **fails closed** on a null auth source or a missing `init` event; the real "401 OAuth access token is invalid" classified as an auth error; usage limits with reset time; invalid output; timeout kill; missing binary; Zod re-validation; draft-7 CLI schemas |
| `packages/document-engine/src/truth-file.test.ts` (6) | profile, project ownership/status/claims, collaborative project, skill support levels, standing answers |
| `apps/api/src/orchestrator/workflow.test.ts` (5) | full discovery → triage → evaluation → report run with idempotent fan-out; guards overriding a model verdict; disabled agent cannot wedge a run; "in scope" metric; schedule fires exactly once |

### Mutation checks (tests proven to fail when the protection is removed)

| Protection removed | Result |
| --- | --- |
| Duplicate-application partial unique index | test failed |
| Environment whitelist (child inherits `ANTHROPIC_API_KEY`) | test failed |
| Auth-source refusal | test failed |
| Lease-token check on completion | test failed |
| Attempt refund on usage limit | test failed |
| (Regression) execution-key fix, before it existed | both new tests failed with the production error |
| (Regression) the 7 independent-review fixes, before they existed | all 7 new tests failed |
| (Regression) "in scope" metric, before the fix | test failed (3 reported for 1) |

## Bugs found in production testing

- **Released or rate-limited tasks became unclaimable.** A released or deferred
  task reused its attempt number and hit `UNIQUE (task_id, attempt)` on
  `task_executions`. Found by the live launchd restart test; fixed in
  `migrations/003_execution_sequence.sql` + `queue.ts`.
- **The real CLI rejected every agent's JSON Schema** (draft 2020-12). Fixed by
  emitting draft-7; verified against the real CLI.
- **A wrapped `setup-token` paste stored half a token** (401). The store script now
  joins a two-line paste, refuses fragments and verifies with one tiny call.
- **The report's "in scope" figure** (above).

## Independent review

Walid's standing preference is to delegate audits to Codex. Codex could not run:
the ChatGPT-account login rejects `gpt-5.5` and `gpt-5.4`, and the account's
default model (`gpt-6-astra`) requires a newer Codex CLI than the installed
0.144.4. An independent reviewer ran instead and reported 10 defects, all
confirmed against the code and fixed, including: the auth-source check accepted a
null source (now fails closed), pay ranges merged across postings, a disabled
agent could wedge a run, and usage-limited attempts spent the daily budget.

## Remaining (needs Walid)

1. Keep **extra usage off** at claude.ai → Settings → Usage, and set a **hard usage
   limit** on Railway (SECURITY.md, "Never being charged").
2. Approve the `railway` npm package so Config as Code can move to
   `.railway/railway.ts` before Railway retires `railway.json` on 2026-12-01.
3. Update Codex (`npm i -g @openai/codex@latest` or the installer you used) so
   audits can be delegated again.
