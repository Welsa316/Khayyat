# Phase 3: autonomous operations, with authority kept by Walid

Recorded 2026-11-12. Test evidence is in [TEST-RESULTS.md](TEST-RESULTS.md#phase-3).

## Where Phase 2 stood (audit, 2026-11-12 morning)

- The 06:00 discovery run and the 09:00 briefing fired on schedule from Railway.
- Notion "Software Engineer, Web Infrastructure" (76, secondary) reached
  `ready_for_submission`; its ATS publishes no form, so it is a hand-prepared
  package. Rotation needs eight answers from Walid; Alarm.com SE stopped after
  three QA failures for Walid to decide.
- **Defect found:** the Mac slept during the morning run. Leases lapsed after
  about 17 minutes and each lapse spent one of the task's attempts, so two
  triage tasks failed outright ("11 agent failures" in the briefing). Fixed
  below.
- No email integration and no submission path existed.

## What Phase 3 adds

| Area | What runs | What stays with Walid |
| --- | --- | --- |
| Reliability | Lease lost to sleep is requeued without spending an attempt (capped by `max_lease_expiries`); `caffeinate` keeps the Mac awake only while tasks run; heartbeat gaps are recorded as sleep; worker health (Chrome, Poppler, Gmail, Claude, current tasks, last error) in every heartbeat; late morning run raises a notification | Closing the lid still sleeps the Mac (see limits) |
| Policy engine | Every external action is decided by `evaluateAction`: allow, require approval, or deny, with a level (0–4) and a reason | Rollout stage, submission policies, per-application approval |
| Live submission | After approval, one `browser_submission` task: the worker re-fills the form, clicks Submit **once**, reads the result page | Approving each submission at stage B; CAPTCHA, sign-in, MFA |
| Verification | Confirmation text and reference → `submitted` with evidence. Anything else → `submission_unverified` and a reconciliation action. Never retried | "It was received" / "It was not received" |
| Email | Read-only Gmail reader on the Mac, every 30 minutes 06:00–22:00, narrow query (ATS senders, employer domains and names) | Connecting Gmail once (`npm run gmail:connect`) |
| Classification | Sonnet classifies; a link to an application is kept only with deterministic corroboration (same thread, sender domain, employer name) | Uncorroborated matches go to review |
| Interviews | Invitation → prep package (Interview Coach, Sonnet), scheduling action with the reply deadline, urgent notification | Choosing times and replying; nothing is committed |
| Follow-ups | Status inquiries planned after `status_inquiry_after_days`, at most `max_follow_ups_per_application`; drafted only | Sending (no sending provider is connected) |
| Rejections | Mark `do_not_contact`, cancel planned follow-ups | — |
| Weekly review | Sunday 18:00, Performance Analyst (Sonnet; Fable only if Walid enables it) on SQL breakdowns with minimum sample sizes | Every recommendation that changes floors, categories, facts or permissions |
| Notifications | Stored in PostgreSQL, shown by the worker as macOS notifications (urgent ones with a sound); no paid SMS | — |
| Command center | Actions grouped (authentication, CAPTCHA, submission approval, missing information, interview scheduling, recruiter response, failed automation, security), with deadlines and defer | Every action in it |

## Rollout stages

| Stage | Meaning | Advances only when (checked by the API) |
| --- | --- | --- |
| **A — shadow** (current) | No real submission at all | — |
| B — supervised | Each submission needs Walid's approval | ≥1 scheduled morning run and ≥1 QA-passed real package |
| C — allowlisted | Sources Walid explicitly authorized may submit unattended | ≥3 verified supervised submissions, none unresolved |
| D — routine | As C, at volume | ≥5 verified pre-authorized submissions, none unresolved |

Advancing needs Walid's signed-in session, an explicit confirmation and met
criteria; elapsed time never advances a stage. Stepping back is always allowed.
Every change is written to the append-only authorization log (a database
trigger refuses updates and deletes). General settings cannot change the stage.

## Rules the code enforces

- **No authority without Walid.** Stage, policies and approvals change only
  through his authenticated routes and are logged. No agent, worker or route
  reachable by the worker can grant authority. `auto_submit_permitted` is
  refused as the default policy, needs an explicit confirmation, and the
  database refuses it without a recorded authorizer.
- **What unattended submission never does:** submit a drafted (unapproved)
  answer or any sensitive answer (pay, start date, relocation, clearance,
  criminal history, self-identification, attestations, references); submit on
  a `manual_only` source; submit at stage A.
- **One attempt, never blind retries.** A database index allows one live
  submission task per application; the submission key is unique; a lost lease
  on a submission becomes `submission_unverified`, not a retry.
- **Untrusted email.** Message bodies are data: no code path executes anything
  a message says. In addition, text that looks aimed at an AI (ignore or
  disregard previous instructions, "system prompt", "send me your password or
  bank details") is flagged as a security concern for Walid. That pattern list
  is a heuristic tripwire, not the protection itself.
- **Nothing is sent.** Follow-ups and replies are drafts. The policy engine
  denies sending outright, and a database trigger still prevents an agent draft
  from being marked sent.
- **No charges.** Subscription auth only; unattended Fable remains refused.
- **No secrets in the database.** Gmail credentials and the Claude token live in
  the Mac Keychain; the browser profile stays on the Mac.

## What runs unattended, honestly

Runs on its own, with the Mac awake and the worker loaded: discovery, triage,
eligibility, research, documents, QA, form inspection, inbox reading (once
connected), classification, interview prep, follow-up drafting, briefings,
weekly review, recovery after sleep or restart, notifications.

Needs Walid: every real submission until he advances to stage C *and*
authorizes a specific source; sensitive answers; CAPTCHAs, sign-ins and MFA;
sending any email; interview times; anything the QA auditor rejected three
times; connecting Gmail; advancing the rollout.

## Known limitations

- **A closed lid sleeps the Mac.** `caffeinate -i` prevents idle sleep only.
  A missed morning run starts when the Mac wakes and a notification flags it
  as late. A scheduled wake (`sudo pmset repeat wakeorpoweron MTWRFSU 05:55:00`)
  needs Walid's password; it is not set.
- **Gmail is not connected yet.** It needs Walid's own Google Cloud OAuth
  client (Desktop app, Gmail API enabled) and one run of
  `GMAIL_CLIENT_ID=… GMAIL_CLIENT_SECRET=… npm run gmail:connect`. Until then
  the inbox check runs once a day and reports "not connected".
- **Submissions run in a visible Chrome window** on the Mac with the agency's
  own profile. A headless or detached submission was not verified and is not
  claimed.
- **Real ATS confirmation pages vary.** Confirmation detection is tested on the
  mock employer (a page with "Thank you for applying" and a reference). On a
  real site an unrecognized confirmation is reported as unverified, which is
  the safe direction; the confirmation email then verifies it.
- **No submission has been made to a real employer.** Production is at stage A.
  The submission lane was demonstrated end to end on the local mock employer
  through the production API and the Mac worker.
- **Follow-ups and reconciliation** are proven by tests and on the local
  dashboard, not yet on a real application.
- **Past applications are still not imported** into the duplicate guard.
