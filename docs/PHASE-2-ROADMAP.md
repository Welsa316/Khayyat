# Phase 2 roadmap (historical)

> Written at the end of Phase 1. Phase 2 is built: see [PHASE-2.md](PHASE-2.md). The current roadmap is [PHASE-3-ROADMAP.md](PHASE-3-ROADMAP.md).

Phase 1 finds, screens and reports. Phase 2 turns the shortlist into submitted
applications without ever submitting on its own. Ordered by value to the actual
bottleneck — the old workflow's lesson is that prep-to-submission conversion, not
discovery, limits outcomes.

## 1. Backlog and history (first — protects every later step)

- Import `SUBMISSION-LOG` history as applications (`status = submitted`) so the
  database duplicate guard covers roles applied to before this platform.
- Import open prepared packets as `ready_for_review` applications with their
  documents as `document_versions`.
- Acceptance: re-discovering a previously applied role can never produce a new
  application; the pipeline shows the true backlog.

## 2. Employer research (enable `employer_researcher`)

- New task kind `employer_research`, spawned only for shortlisted S/A roles with
  `missing_information` findings (benefits, real on-site expectation, req still
  open). WebSearch/WebFetch only, public pages, every answer sourced.
- Feeds back into a re-evaluation; resolves the matching "Verify before applying"
  action automatically when answered from an employer-owned page.

## 3. Document generation (enable `resume_tailor`, `cover_letter_writer`)

- Task kinds `resume_tailoring`, `cover_letter`; triggered by a human clicking
  "Prepare" on a shortlisted role, never automatically for every job.
- Start from the category's master resume; store the ATS audit (direct, partial,
  gaps, keywords deliberately not added) with the version; render one page with
  the existing pandoc recipe (DejaVu Sans, 10 pt, 0.6 in margins).
- Deterministic claim check before saving: every project, metric and technology
  must trace to the truth file; prohibited claims are rejected.
- Cover letters default to "not needed".

## 4. Application preparation (enable `application_preparer`)

- A checklist per application: knockout answers from standing answers only,
  unanswered questions (e.g. driver's license) surfaced, blockers (account walls,
  CAPTCHAs) flagged before Walid opens the form, estimated minutes.
- Handoff to the existing human-started laptop run for browser-assisted
  submission; Walid confirms each submission and attaches evidence
  (`submission_evidence`).

## 5. Recruiter communications (enable `recruiter_communications`)

- Inbound threads stored in `communications`; drafts only; meetings first;
  never an invented excuse. Sending stays human.
- Handshake inbox coverage requires Walid's signed-in browser session.

## 6. More discovery sources (compliant only)

- More public ATS boards (SmartRecruiters, Workable, Recruitee public APIs;
  Workday has no public API — use employer career pages only where they publish
  a feed).
- USAJOBS official API (free key) and Louisiana state jobs feeds.
- Local employers (LCMC, Ochsner, Tulane, Entergy, Jefferson Parish) via their
  published feeds where available.
- LinkedIn and Indeed: no scraping. Indeed only via an authorized connector inside
  a claude.ai-authenticated session; LinkedIn via job alerts delivered to email.

## 7. Analytics (enable `analytics_analyst`)

- Weekly funnel narrative from `metric_snapshots`, focused on where applications
  are lost after the shortlist.

## Platform work

- Migrate Railway Config as Code to `.railway/railway.ts` before 2026-12-01 (needs
  the `railway` npm package — awaiting approval).
- Consider moving the Railway region from `europe-west4` to a US region.
- Before moving the Chief of Staff back to Fable: confirm on the Max plan that
  Fable draws on the subscription and not on usage credits, with extra usage
  turned off, and verify `--fallback-model` behavior on a Fable outage.
- An eval harness for agent quality using each agent's `evaluationCriteria`
  against a fixed set of real postings.
