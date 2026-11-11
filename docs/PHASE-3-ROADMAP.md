# Phase 3 — technical roadmap

Ordered by impact on applications Walid actually submits. Phase 2 built the
production line up to a QA-passed package and a prepared form; the constraint
now is how quickly a human-approved package becomes a verified submission, and
how much of Walid's attention each one costs.

## 0. Import past applications (first: protects every later step)

- Import the old `SUBMISSION-LOG` history as `submitted` applications so the
  database duplicate guard covers roles applied to before this system.

## 1. Submission with approval (the biggest lever)

- **One-click submit from the dashboard for the browser lane.** The visible
  Chrome window is already filled and stopped before Submit. Phase 3 adds an
  explicit "Submit now" approval per application that clicks Submit in that
  window, captures the confirmation page (screenshot + reference number) as
  evidence, and moves the application to `submitted`. The approval is per
  application, logged, and the submission key already prevents doubles.
- **Confirmation capture.** Detect confirmation pages and confirmation emails
  (below) and attach them as evidence automatically, so "submission unverified"
  becomes rare.
- Keep CAPTCHAs, sign-ins, MFA and account creation human-only.

## 2. Gmail (read-only) for confirmations and replies

- Connect the Gmail API with the `gmail.readonly` scope using Walid's own
  Google OAuth client (the worker's `setup-token` cannot reach claude.ai
  connectors). Store the refresh token in the Mac Keychain.
- Poll a narrow query (from known employer and ATS domains, plus job-alert
  senders) and feed messages to the existing classifier.
- Parse LinkedIn, Indeed and Handshake job-alert emails into discovery leads:
  the permitted way to cover those boards.
- Still no sending; drafts stay drafts.

## 3. Broader form coverage

- Lever custom questions and Ashby forms: inspect the rendered form in the
  agency's Chrome profile (read-only) to build the question list.
- Workday and iCIMS employers (common for hospitals and universities): these
  require accounts; support an assisted flow where Walid signs in once in the
  agency profile and the agency fills subsequent forms.
- Reusable answer memory: answers Walid gives to sensitive questions (salary
  range, start date) stored as verified facts with an expiry, so they are asked
  once per period, not per application.

## 4. Quality and learning

- An evaluation harness: replay each agent on a frozen set of real postings
  and score against its `evaluationCriteria` before any prompt or model change.
- Track interview and rejection outcomes per score band and per category;
  recalibrate the 100-point weights from outcomes instead of intuition.
- Schedule the Performance Analyst weekly on metric snapshots.

## 5. Platform

- Run `railway config plan` and `railway config migrate cutover` (the
  authoring file is committed; the cutover changes production settings and is
  left to Walid).
- Move the Railway region from `europe-west4` to a US region.
- Fable for the Chief of Staff only after confirming, on the Max plan with
  usage credits off, that unattended Fable cannot bill; then enable
  `allow_fable_unattended`.
- Upgrade Codex so audits can be delegated again.
