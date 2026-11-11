# Phase 2: the recruitment production line

Recorded 2026-11-11. The plan is in [PHASE-2-PLAN.md](PHASE-2-PLAN.md); the next
phase in [PHASE-3-ROADMAP.md](PHASE-3-ROADMAP.md); test evidence in
[TEST-RESULTS.md](TEST-RESULTS.md#phase-2).

## What it does

Every morning (06:00 Central) discovery, triage and the eligibility audit run as
in Phase 1. Each audit now produces a configurable 100-point qualification
score with a stored reason for every point. Jobs scoring 85 or more (priority)
or 70 or more (secondary), with no hard disqualifier, become **applications**,
within a daily cap. Each application then moves on its own:

| Step | Who | What is stored |
| --- | --- | --- |
| Employer research | Worker fetches the employer's own pages; Employer Researcher (Sonnet, no tools) | Brief with legitimacy, stability, benefits, talking points and the pages used (reused 30 days) |
| Resume | Resume Architect (Opus); deterministic Harvard-style renderer; headless Chrome PDF | Versioned resume, PDF, extracted text, profile version, model |
| Cover letter | Application Writer (Sonnet), when useful | Versioned letter and PDF, or the reason it was skipped |
| QA | Deterministic checks (worker and again on the API), then Document QA Auditor (Opus) | Every finding; at most `max_document_revisions` regenerations, then Walid decides |
| Form inspection | Greenhouse question API, Lever standard fields; Application Operator (Sonnet) for open questions | An answer plan: every field with its source and status |
| Browser preparation (approved per application) | Worker drives a visible Chrome window with the agency's own profile | Fields filled, files attached, screenshot; stops before Submit |
| Submission | **Walid** | Evidence; without it the application stays "submission unverified" |

08:30 reconciliation withdraws applications whose posting closed. 09:00 the
Chief of Staff (Sonnet) writes the briefing from SQL-computed figures. Every
Monday each recruiter proposes employers for the watchlist; a proposal becomes a
discovery source only when a public job board is verified.

## Rules the code enforces

- **Truth.** Every claim in a resume or cover letter cites the keys of the
  verified facts it rests on. A claim with no citation, or citing an unverified,
  prohibited or form-only fact, is a QA blocker. The PDF text must contain every
  reviewed bullet. Changing a cited fact sends unsubmitted packages back to
  generation.
- **No submission, no sending.** Nothing in the system clicks Submit or sends
  email. `submitted` requires stored evidence (a database trigger), the
  submission key prevents doubles, and agent drafts can never be marked sent
  (another trigger).
- **Sensitive questions** (pay, start date, relocation, travel, clearance,
  criminal history, self-identification, legal attestations, references) are
  never answered automatically; the API clears any such field a worker sends.
- **Isolation and bounds.** Each application advances in its own transaction;
  a failed step pauses that application only. QA revisions, retries, Opus
  escalations and per-agent daily runs are all capped.
- **No charges.** No API keys; unattended Fable is refused at claim time
  (including as a fallback model) and again in the runtime.

## Known limitations

- **Claude in Chrome is not available to the worker.** Under `setup-token`
  auth it loads no browser tools (verified on this Mac with
  `scripts/probe-chrome.ts`; Anthropic's docs say the same). Browser
  preparation uses Chrome's DevTools protocol in a separate agency profile
  instead. It was demonstrated on the local mock employer only; on a real
  employer it runs only after Walid approves that application.
- **No automated submission.** No ATS the agency reads offers a candidate-side
  submission API; Lane A is an interface tested against the mock sandbox.
- **Form coverage.** Greenhouse forms are inspected through the public question
  API; Lever uses its standard fields (custom questions are not inspected);
  Ashby and others are prepared by hand from the answer plan.
- **Gmail is not connected.** `setup-token` cannot reach claude.ai connectors.
  Messages are imported on the Communications page and classified there; the
  Gmail API reader is a Phase 3 item that needs Walid's own Google OAuth client.
- **LinkedIn, Indeed and Handshake** are not searched: there is no permitted
  automated access. Their job-alert emails are the planned route (Phase 3).
- **Usage.** On Max 5x one application costs roughly two to four Opus runs
  (resume and QA, more with revisions). The Resume Architect's daily limit (8)
  was reached in the acceptance run; work resumes the next day. Raise the
  limits on the Team page if Walid wants more throughput.
- **QA is strict by design.** In the first production run it failed most
  packages for real overstatements (and one letter addressed to the wrong
  company). Some findings are judgment calls; Walid can regenerate or edit facts.
- **The worker supplies the PDF bytes.** The API re-checks QA on the extracted
  text the worker reports and that every bullet appears in it, but it does not
  re-extract the PDF itself (Railway has no PDF tooling).
- **Past applications are not imported.** Roles Walid applied to before this
  system are not in the duplicate guard yet (Phase 3, first item).
- **Railway Config as Code** cutover (`railway config plan`, then
  `railway config migrate cutover`) is left to Walid.
