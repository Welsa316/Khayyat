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

---

<a id="phase-2"></a>
# Phase 2 results

Recorded 2026-11-11. "Verified in production" means observed on Railway with the
Mac worker and real agent runs on the subscription (every agent run reported
`apiKeySource: "none"`). Production runs: discovery `095a1b9f`, briefing
`0799b75d`.

## Acceptance test (brief §14)

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Launch the Mac worker | **Verified in production** | launchd worker reinstalled with the Phase 2 build; heartbeats online |
| 2 | Trigger the workflow | **Verified in production** | Manual discovery run (same path as the 06:00 schedule) |
| 3 | Two or more specialized recruiters | **Verified in production** | Software Engineering and IT recruiters triaged (Sonnet); Business recruiter ran today too |
| 4 | Genuine current opportunities, permitted sources | **Verified in production** | 42 public employer boards, 3,561 postings |
| 5 | Deduplicate and persist | **Verified in production** | Re-fetch matched existing jobs (0 duplicates); 111 active jobs |
| 6 | Evaluate against the verified profile | **Verified in production** | Opus auditor with the new rubric; every requirement classified; 100-point score stored with reasons |
| 7 | Select a qualified job | **Verified in production** | Alarm.com Software Engineer (80, secondary) and Software Rotation Program Associate (73, secondary) opened as applications |
| 8 | Research the employer | **Verified in production** | Worker fetched the employer's pages; brief stored with its sources |
| 9 | Tailored Harvard-style PDF resume | **Verified in production** | Opus resumes, every claim citing fact keys; one page after the fit fix (pdfinfo page count 1) |
| 10 | Cover letter | **Verified in production** | Sonnet letters; one addressed to the wrong company was caught by QA and fixed on revision |
| 11 | Independent QA | **Verified in production, strict** | Opus QA plus deterministic checks on every package. It passed the mock package and an earlier Alarm.com revision; it failed most packages for real overstatements ("finished" for work still deploying, an added job title). The Software Engineer package hit the revision limit and went to Walid; the Rotation package's next revision waits on the Resume Architect's daily limit (8/8 used) |
| 12 | Application pipeline entry | **Verified in production** | Applications with full history, tasks, documents and QA reviews |
| 13 | Browser-assisted preparation | **Verified in production on the mock employer; limitation documented** | Visible agency Chrome window filled 8 fields from verified facts, attached the QA-passed resume, left salary and gender blank, found Submit and stopped. Claude in Chrome is unavailable under setup-token auth (probe + docs). Real employer forms need Walid's approval per application and were not touched |
| 14 | Simulated interruption | **Verified in production** | Mock showed a CAPTCHA: application paused with a `captcha` action ("Complete the CAPTCHA … The agency never solves CAPTCHAs"), last completed step and resume instructions |
| 15 | Resume after interruption | **Verified in production** | Gate cleared, action marked done: application resumed, form re-filled, stopped before Submit, `ready_for_submission` |
| 16 | Records in PostgreSQL | **Verified in production** | Read back through the authenticated API: applications, events, documents (PDF + HTML), QA reviews, research, form plan, browser result, actions |
| 17 | Records in the Railway dashboard | **Partially verified** | The deployed dashboard is the build verified in a real browser locally (14 pages, 1440px light and 375px dark, zero overflow, no errors) against seeded demo data; production data was read through the same API. The production dashboard itself was not opened (that needs Walid's password) |
| 18 | Daily operational report | **Verified in production** | Chief of Staff (Sonnet) briefing from SQL metrics, led with what needs Walid |
| 19 | One failure does not stop other jobs | **Verified in production and by test** | The Software Engineer package blocked on QA while the mock and Rotation packages kept moving; a permanently failed step pauses only its application (integration test) |
| 20 | No real application submitted, no email sent | **Verified in production** | 0 applications with a submission time; 0 communications sent (none exist); mock employer submission log empty |

## Defects found by the production run (all fixed and redeployed)

- Facts dropped each project's classification, so "paid client work" was not
  citable; QA correctly refused it. Facts now carry classification and section.
- Every resume ran to two pages; added a length budget and a one-page fit.
- QA counted deterministic and reviewer "major" findings separately; now together.
- A visa question was matched by the school rule; a citizen's visa answer is now mapped.
- The briefing counted the test fixture's action and documents; excluded.

## Independent review

Codex could not run (the installed CLI offers only models the ChatGPT account
rejects). An independent reviewer audited the backend and reported 13 defects;
all were confirmed in the code. Twelve were fixed with regression tests; one
(legacy applications skipping the daily cap) cannot occur because production
had no Phase 1 applications.

## Automated tests: 136 passing

| Area | Covers |
| --- | --- |
| Application lifecycle (8) | DB transition table equals the code's; illegal moves refused in code and by trigger; `submitted` needs evidence; click vs confirmed submission; no double submission; block and resume; dismiss does not resume |
| Pipeline (13) | qualified → ready end to end; bounded QA revisions; API re-check beats a worker's pass; sensitive answers cleared server-side; isolation; CAPTCHA pause and resume; caps and ordering; no reopening a submitted role; fact change sends packages back; reconciliation; classification with and without confidence; drafts never sent |
| Workflow (10) | discovery to audit with scores; briefing run; schedules per kind; Opus escalation once; Fable never claimed (model or fallback) |
| Scoring (9) | hard disqualifier beats score; preferred never rejects; unrelated project is not a mandatory match; hourly annualized; missing pay flagged; configured weights; archive vs reject |
| Facts (5) | keyed facts; unchanged re-import changes nothing; human edits survive; verification logged; removed facts deleted |
| Documents and QA (16) | renderer; every QA rule with a seeded defect; combined majors; real headless-Chrome PDF read back by pdftotext passes QA |
| Worker (18) | Greenhouse parsing; mapping and sensitive refusal; visa mapping; SmartRecruiters, Workable and JSON-LD parsing; ATS detection; real headless Chrome fill, upload and stop-before-Submit; CAPTCHA and sign-in detection; sandbox submission |
| Phase 1 suites | queue, ingest, runtime (now including the Fable refusal), truth file |

### Mutation checks (each protection removed, its test seen failing)

Evidence for `submitted`; the DB transition check; hard-disqualifier routing;
preferred-never-rejects; the API's own QA re-check; the revision budget; the Fable
claim gate (model and fallback); the Fable runtime gate; human edits surviving
import; sensitive questions (worker mapping and server re-check); unverified facts
blocking claims; per-application isolation; classifier confidence; agent drafts
never sent; never reopening a submitted role; fact changes invalidating documents;
rendered text matching content. **19 of 19 failed when removed.**

# Phase 3

Recorded 2026-11-12. Production is at rollout stage **A (shadow)**: no
application was submitted to a real employer and no email was sent. Every
agent run used the subscription (`auth: none` in the worker log). Codex could
not run (same CLI/model problem as Phase 2), so verification is native, with
every protection mutation-checked.

## Live demonstration (production API, Mac worker, local mock employer)

| Item | Status | Evidence |
| --- | --- | --- |
| Deploy, migrate, restart the worker | **Verified in production** | Migration 005 applied on boot; `/api/autonomy` reports stage A, default policy `review_required`, empty authorization log; worker reinstalled, signed in with the subscription token, health reported (Chrome, Poppler, Claude ready, Gmail not connected) |
| Scheduled startup | **Verified in production (Phase 2 schedule)** | The 06:00 discovery and 09:00 briefing fired from Railway; the stage-B criterion counts 1 scheduled morning run |
| Coordinated agents through QA | **Verified in production** | Test application: research (Sonnet), resume (Opus), letter (Sonnet), QA (Opus, passed, no findings), form inspection |
| Unknown question routed to Walid | **Verified in production** | "Why are you interested in…" refused by the operator agent (no verified fact); salary and gender left as sensitive; a test answer was entered by hand for the mock only |
| Interrupted submission | **Verified in production** | Mock CAPTCHA on, submission approved: `blocked_before_submit`, CAPTCHA action with resume point `ready_for_submission`, mock received nothing |
| Resume and live submission with receipt | **Verified in production (mock employer)** | Gate cleared, action resolved, approval again: worker clicked Submit once in a visible Chrome window, `clicked_confirmed`, evidence `ats_reference` MOCK-FORM, status `submitted`, notification delivered as a macOS notification; the mock logged exactly one form |
| Duplicate protection | **Verified in production and by test** | A second approval returned 409; DB index allows one live submission task |
| Simulated submission never counted as real | **Verified in production** | Stage-C criteria still "0 verified supervised submissions"; the weekly review counts 0 submissions and 0 interviews this week |
| Recruiting email classification | **Verified in production (imported test message)** | A test interview invitation: Haiku classified it, the link was corroborated, status `interview_requested`, interview prep package (Sonnet), scheduling action with deadline, urgent notification, reply saved as a **draft** |
| Gmail monitoring | **Blocked (needs Walid)** | Reader tested against a fake Google server (read-only requests only); production reports "not connected" until `npm run gmail:connect` |
| Follow-up drafting | **Verified by test only** | No real submission is old enough; tests prove one draft per due date, never sent, none after a rejection |
| Unverified submission reconciliation | **Verified by test and local dashboard** | Real headless Chrome against a silent mock: `clicked_unverified`; API marks `submission_unverified`, never retries; "not received" and confirmation-email paths tested |
| Recovery after sleep or restart | **Verified by test; restart observed** | Lapsed leases requeue without spending attempts (capped); a lost submission lease becomes unverified; worker restarts released leases cleanly. A mid-task restart was not exercised in production |
| Weekly strategy review | **Verified in production** | Performance Analyst (Sonnet) on SQL metrics, 112 jobs discovered, 0 verified submissions, recommendations needing approval labelled |
| Policy enforcement | **Verified by HTTP tests and on the local dashboard** | Stage A refuses approval with "Rollout stage A (shadow): no real submissions."; stage advance refused without criteria; general settings cannot set the stage. Not exercised against a real production application on purpose |
| Dashboard | **Verified locally; deployed** | Autonomy, command center, application and reports pages on seeded demo data, 1440 light and 375 dark, 0 overflowing elements on 9 pages, no script errors. The production dashboard was not opened (needs Walid's password) |
| Usage safeguards | **Verified in production** | Per-agent daily limits in force (e.g. resume 2/8 today); Fable refused unattended; no API key |
| No unauthorized external actions | **Verified** | 0 real submissions, 0 sent emails; test application withdrawn; mock stopped |
| Supervised real submission | **Not done (needs Walid's authorization for a specific employer)** | — |

## Defects found by the demonstration (fixed, tested, redeployed)

- A reply deadline written without a year ("Friday Nov 14") was stored as 2001.
- A linked interview invitation opened a second, redundant review action.
- The weekly review covered the week before the one just finished, and its
  submission, QA, reply and action counts included test fixtures.
- From the dashboard build: the generic action route shadowed Defer; rejecting a
  submission left its approval open; recording evidence left the reconciliation
  open; worker health was not exposed.
- The test-fixture route reused a withdrawn application.

## Automated tests: 174 passing

New in Phase 3: policy engine per stage and policy; append-only authorizations;
unattended submission blocked by drafted or sensitive answers; one live
submission per application; confirmed, unverified and blocked outcomes; lease
loss on a submission; sleep-tolerant lease recovery; confirmation-email
verification; uncorroborated matches; prompt-injection flags; interview handling;
follow-up planning; deadlines; weekly window and test exclusion; HTTP routes for
approval, rollout, policies, settings, defer, reject and evidence; real headless
Chrome submission (confirmed, silent, CAPTCHA before and after filling); Gmail
reader against a fake Google server.

### Mutation checks: 29 of 29 failed when the protection was removed

Stage A denial; manual-only; drafted answers; sensitive answers; authorization
required for unattended policies (SQL); append-only log (SQL); one live
submission (SQL); click without confirmation; lost submission lease never
requeued; sleep refund; email corroboration; injection flag; no follow-up after
rejection; follow-ups never sent; confirmation required in the worker; no click
behind a late CAPTCHA; refused Gmail grant surfaces; stray approval cleared;
stage criteria; settings cannot set the stage; unattended never default;
unattended needs confirmation; defer reachable; reject closes the approval;
evidence closes reconciliation; year-less deadlines; no duplicate review; weekly
window; test submissions excluded. One check first stayed green (the CAPTCHA
test hit the early path); a late-CAPTCHA mock mode was added and it now fails.

# Reliability and remote agents (December 2026)

Local test database; production deploy pending (see the end of this section).

## Automated tests: 195 passing

Reliability: interruptions (sleep, restart) recorded as `interrupted`, not
failed, and kept out of daily limits and failure counts; exponential backoff
after an interruption; a cap that ends in one self-resolving notice per task
kind; a deferral cap; the failure-class table; migration 006 reclassifying
historical lease expiries and resolving their notices while keeping the
records. The application ladder (prepared, approved, attempted, submitted,
confirmed).

Remote MCP, over real HTTP with the official SDK client: registration,
authorization, consent, PKCE token exchange, tool listing, claim and complete a
triage task (applied exactly as the worker's would be), invalid output rejected
as a validation failure, allowlist enforced, another executor's lease refused
(complete, renew and fail), the remote-access switch and revocation cutting
tokens, authorization refused while off, single-use codes, refresh rotation and
replay revocation, client secret required, foreign resource refused at
authorization and at exchange, unapproved redirect URIs refused, proposals
filed rather than acted on, remote agents never shown as the Mac worker.

### Mutation checks

Reliability and ladder: 14 of 14 failed when the protection was removed.
Remote MCP: 12 of 12. Three first stayed green because a second layer caught
the fault (the queue's own lease check, the exchange-time resource check, the
service's output validation); the tests were changed to exercise each layer on
its own, and each now fails.

## Not yet tested

- A real Claude or ChatGPT connector against the deployed endpoint. This needs
  the deploy, `PUBLIC_URL` and the connector added from your account.
- The Mac worker's offline alert with a remote agent active (same filter as
  the tested overview and System queries; the alert is hour-gated and has no
  direct test).


## Phase C: funnel analytics (December 15)

- Full suite: **198 passed** across 22 files (`npx vitest run`). Typecheck is
  clean across all workspaces.
- Rejection-reason grouping (`rejection-reasons.test.ts`) is checked against
  all 128 real production triage reasons:
  - seniority 98, outside category 20, support queue 6, class year 3,
    location 1, other 0;
  - one misfile ("rather than IT support" filed under Location) was found and
    fixed.
- Cohort funnel (`funnel.test.ts`, "cohort funnel"): one job stops at each
  stage, plus a test application, a re-triaged job, an old job and a test
  fixture. It asserts:
  - every stage count;
  - that every in-scope job is accounted for exactly once;
  - the rejection reasons per stage;
  - that deferred decisions are excluded from "waiting on you";
  - that the category and source tables agree with the funnel.
- Mutation checks: 11 of 11 went red, each against a passing baseline.
  - The mutations:
    - test jobs included
    - test applications included
    - rejection counted as a reply
    - rejection counted as an interview
    - wrong "previously known" window
    - audits counted for re-triaged jobs
    - deferred actions counted
    - unscored audits misfiled
    - prescreen reason taken from the wrong entry
    - breakdown counting non-advanced audits
    - breakdown including test jobs
  - The first run had two green mutations, "test applications" and "audits of
    re-triaged jobs", because the test had no fixture for either case. Fixtures
    were added, and both now fail when broken.
- Metrics page, checked in the browser against the local demo database:
  - 1280 px light: no truncated stage labels;
  - 375 px dark: no horizontal overflow (scroll width 375).

## Phase C: source discovery guards (December 15)

- Full suite: **205 passed** across 24 files. Typecheck is clean.
- `source-discovery.test.ts` (5 tests) runs real scouting tasks through the
  real validator and writer. It covers:
  - the weekly activation cap;
  - the total source cap;
  - junk names dropped;
  - unverified suggestions never switched on;
  - the idle-source proposal: only sources that are both old and idle, with no
    duplicate, quiet after a dismissal, never pausing by itself, and run by the
    weekly review.
- `detect-ats.test.ts` (2 tests) checks that a careers page disallowed by
  robots.txt is never fetched, and is read when allowed.
- Mutation checks: **9 of 9 red**:
  - weekly cap
  - total cap
  - name guard
  - in-scope filter
  - source age
  - dismissal memory
  - name guard wired into scouting
  - check wired into the weekly review
  - robots.txt check
- The name guard was run against all 47 real production suggestions. It
  rejects 11, all of them junk, and keeps every real employer name.
