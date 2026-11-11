# Phase 2 — implementation plan

Recorded 2026-11-11. Phase 1 (discovery → triage → audit → report, verified in
production) is kept and extended; nothing that works is rebuilt.

## Verified constraints that shape the design

| Fact (checked on this Mac or in Anthropic's docs) | Consequence |
| --- | --- |
| `--chrome` under the worker's `setup-token` auth loads **zero** browser tools (probe: `scripts/probe-chrome.ts`); the docs say Chrome integration stays off with a setup-token | Claude in Chrome cannot drive unattended preparation. Lane B uses a separate, visible Chrome window (own profile) driven by `playwright-core`; it fills verified answers, attaches documents and stops before Submit |
| Docs: in `-p` mode a Fable request that would bill to usage credits "bills it without asking"; Max includes Fable only up to 50% of weekly limits | No unattended Fable. The worker refuses the Fable family unless `allow_fable_unattended` is switched on. The Chief of Staff stays on Sonnet |
| WebSearch billing on a subscription is not documented | Employer research fetches pages deterministically in the worker; the researcher agent has no tools |
| `setup-token` "can't … fetch claude.ai connectors" | Gmail is not reachable through the worker's Claude. Communications get a classifier, an import path and a Gmail-API (read-only scope) reader that needs Walid's own Google OAuth client |
| No ATS (Greenhouse, Lever, Ashby) offers a candidate-side submission API; Greenhouse's job-board application endpoint needs the employer's key | Lane A ships as an adapter interface tested against a mock ATS. Real submission stays human |
| Chrome 157 and `pdftotext` are installed | Resumes are rendered to PDF by headless Chrome and checked for extractable text deterministically |

## Production line

Each qualified job becomes an **application** with its own durable state;
applications advance independently, so one failure never blocks another.

```
discovery 06:00 → triage (Sonnet; software low-confidence → Opus) → audit (Opus)
  → 100-point score → priority ≥85 / secondary ≥70 → application (daily cap)
  → employer research (Sonnet, deterministic fetch, 30-day cache)
  → resume (Opus, fact-traced JSON → Harvard HTML → PDF) → cover letter (Sonnet)
  → QA (deterministic checks, then Opus review) → revise ≤2 → documents_ready
  → form inspection (Greenhouse questions API / Lever form) → answer plan
  → [approved] browser preparation (stops before Submit) → ready_for_submission
  → human submits + evidence → submitted
reconciliation 08:30 · briefing 09:00 (Chief of Staff, Sonnet)
```

## Work items

1. Migration 004: application state machine (21 states, DB-enforced transitions,
   evidence required for `submitted`), pipeline tasks, scoring columns,
   candidate facts + changelog + profile versions, document files and QA
   reviews, employer research, watchlist, communications classification,
   human-action resume fields, schedules, settings.
2. Scoring: configurable 100-point score and routing; auditor rubric with
   per-requirement confirmed / partial / unverified / not-met.
3. Candidate facts: derived from the truth file, editable and verifiable in the
   dashboard, every change logged, profile versions hashed.
4. Agents: employer researcher, resume architect, application writer, QA
   auditor, communications classifier, performance analyst; employer scouting
   for recruiters; Opus escalation for the software recruiter.
5. Document engine: resume JSON with fact ids per bullet, Harvard renderer, PDF,
   deterministic QA (fact tracing, em dashes, contact, employer/title, dates,
   text extraction, page count).
6. Pipeline orchestrator, hydration and result writers for every new task kind.
7. Worker: PDF rendering, QA, form inspection, Lane B browser preparation.
8. Discovery: SmartRecruiters, Workable and schema.org JobPosting adapters, ATS
   detector, editable employer watchlist, source reliability.
9. Communications: classifier, application matching, status suggestions,
   follow-up drafts (never sent).
10. API routes and dashboard: overview, filters, job evaluation, Kanban,
    application detail, action center, agent operations, settings, watchlist,
    profile editor, communications.
11. Mock employer (ATS sandbox + application form + CAPTCHA/login variants).
12. Tests for every category in the brief; acceptance run in production.

## Out of scope for Phase 2 (by the brief or by verified limits)

- Final submission of real applications (human only).
- Sending email or replying to recruiters.
- LinkedIn, Indeed and Handshake scraping (no permitted method; job-alert
  emails are the supported path once Gmail is connected).
