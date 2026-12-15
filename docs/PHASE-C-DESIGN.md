# Phase C designs and Phase D architecture

Status: **design only**. Nothing in this document is implemented yet except
where it says "exists". The funnel analytics it builds on are implemented (see
`apps/api/src/orchestrator/funnel.ts` and the Metrics page).

The production funnel shows where to spend effort. Of 1,095 roles, the
prescreen removes most of them, mainly for location and seniority. Triage
rejections are mostly seniority (98 of 128). So more volume only helps if it is
volume of *entry-level, US-eligible* roles. Both designs below aim at that, not
at raw listing counts.

---

## 1. Employer and source discovery agent

### What exists

- `employer_scouting` runs only when started by hand. Each category's recruiter
  agent suggests up to 20 employers. The worker then detects each employer's
  board: Greenhouse, Lever, Ashby, SmartRecruiters, Workable, or schema.org
  `JobPosting` markup on the employer's own careers page.
- Uniqueness is already enforced: one watchlist row per `normalized_name`, and
  one discovery source per `(adapter, board_token)`.
- **A verified board is activated immediately, without approval**
  (`applyScouting` in `apply-pipeline.ts`). Unverified suggestions wait as
  `proposed`. This is a reading source, not a submission permission, but it
  does widen what the agency reads without a human decision. See decision D1
  below.
- External agents connected over MCP can propose sources. Those only ever land
  as `proposed`.

### What changes

1. **Leads come from facts first, model memory second.** These lead sources are
   deterministic and free:
   - Employers named in job-alert emails (section 2) that have no source yet.
   - Employers already in `employers` (from past applications and imports)
     whose careers page has no source yet.
   - Employers that are shortlisted, or close to it, on a board the agency
     doesn't watch directly.

   Model suggestions (today's scouting) come after these. They are also the
   only lead source that can invent a wrong employer.
2. **Verification stays strict.** A source counts only if it is one of:
   - an official public job-board endpoint the ATS documents for this purpose;
   - `JobPosting` markup on the employer's own domain, fetched with the
     existing robots.txt-respecting fetcher.

   Never allowed: aggregators whose terms forbid automated access (LinkedIn,
   Indeed, Glassdoor, ZipRecruiter), anything behind a sign-in, and anything
   needing a CAPTCHA or headless evasion.
3. **Yield decides what stays.** The Metrics source table already shows, per
   source, the in-scope and shortlisted counts from the same cohort. A weekly
   check then creates one `agent_proposal` human action per source to pause,
   naming the numbers behind it:
   - zero in-scope roles over 60 days and at least 8 fetches; or
   - repeated `not_found`.

   Pausing still needs approval. Repeated fetch failures already raise
   `source_failing`.
4. **Bounded and scheduled.** One scheduled run per week, opt-in through the
   Scheduling page like the other schedules. Each run allows at most 20 new
   proposals and 10 activations (if D1 keeps auto-activation), plus a hard cap
   on enabled sources (default 400) above which nothing is activated without
   approval. It never deletes or rewrites existing rows.
5. **Measured.** Each run records how many leads it checked, verified, proposed
   and activated. The funnel's "new vs previously known" split shows whether
   new sources produce new roles or the same roles again.

### Safeguards kept

- **No fabricated qualifications.** Discovery never touches candidate facts.
- **No submissions.** A source is read-only. Its submission policy stays
  `review_required` through `source_policies`, whatever discovery does.
- **No prohibited scraping.** See the allowed list in item 2.
- **No duplicates.** The existing unique keys cover employers and boards. Jobs
  already dedupe across sources by canonical key.

### Build steps (when approved)

1. Fact-based lead generators as SQL in the API. These need no model call.
2. Reuse the worker's existing detection for verification. Add a run kind,
   `source_discovery`, with one task per batch of leads.
3. A weekly yield check that creates pause proposals.
4. Tests:
   - caps hold;
   - an unverified lead is never activated;
   - a lead from a prohibited domain is refused;
   - a pause proposal names the right source;
   - re-running a batch creates nothing twice.

   Each test gets a mutation check, as before.

---

## 2. Job-alert email ingestion (after Gmail OAuth)

### What exists

- Gmail access is read-only (`gmail.readonly`). The credentials live in the Mac
  Keychain, never in the database (`npm run gmail:connect`).
- The current sync query fetches only mail from ATS senders, from domains of
  employers applied to, or naming those employers. Job-alert digests are
  mostly outside that query, so they aren't fetched today. The classifier
  already has a `job_alert` class for any that slip in, and ignores them.

### Design

1. **An explicit sender allowlist.** A new setting, `job_alert_senders`,
   defaults to empty. You add the alert senders you actually subscribe to. The
   worker runs a second narrow query, `from:(…listed senders…) newer_than:2d`,
   which never reads any other mail.
2. **Deterministic parsing, no model.** Each known alert format gets a small
   parser that extracts employer, title, location and posted date. Unknown
   formats are counted and skipped. Email content stays untrusted: the parser
   reads fields and never follows instructions.
3. **An alert is a lead, not a job.** The agency does not follow the alert's
   tracking links, and does not open job pages on platforms whose terms forbid
   automated access. Each alert item goes down one of three paths:
   - It matches a role already known, by normalised employer and title. Its
     "seen again" timestamp is updated, and the funnel counts it as previously
     known.
   - The employer has a watched source. The next discovery run picks the role
     up from the employer's own board, where it can be applied to legitimately.
   - The employer has no source. It becomes a lead for the source discovery
     agent (section 1).
4. **Minimum storage.** The agency stores only the extracted fields, the Gmail
   message id (so nothing is processed twice) and the sender. Bodies are not
   kept. Mail is never labelled, archived, marked read or sent.
5. **Measured.** The funnel gains an "alert leads" line: items parsed, matched
   to known roles, matched to a watched employer, and turned into new source
   leads. This shows directly whether alerts add anything the boards miss.

### Safeguards kept

- Only listed senders are read.
- No link-following into restricted platforms.
- No automatic replies.
- The same duplicate checks apply.
- An alert can never create an application. Only a role from an authorized
  source can.

### Build steps (when Gmail is connected)

1. The `job_alert_senders` setting and the second query.
2. Parsers for the senders you list, with fixtures taken from your real alerts.
   They are stored in the repo only after removing anything personal.
3. Lead matching, hand-off to source discovery, and the funnel line.
4. Tests:
   - mail from an unlisted sender is never fetched;
   - the same message twice gives one lead;
   - an injection attempt in an alert body is treated as text;
   - unknown formats are counted, not guessed.

---

## 3. Phase D: departments (architecture only, not implemented)

The aim is to add departments later without new infrastructure and without
weakening any control. A department is **a set of task kinds, the agents
allowed to run them, and the external actions it may request.** It runs on the
same:

- Railway PostgreSQL;
- deterministic orchestrator and Postgres queue;
- local worker and executor registry;
- `human_actions` approval queue;
- append-only `authorizations` log and audit log;
- dashboard.

No department brings its own scheduler, queue, credentials store or paid API.

### What to add when the first second department starts

1. **A `department` key on task kinds and agent configs.** Recruitment is the
   first and only one today. The registry in `executors/registry.ts` already
   describes each task kind, what it shares and who may run it. Adding the
   department there keeps one source of truth.
2. **Authority defined in code.** Each department declares the external
   actions it may *request*, such as "draft email" or "propose meeting time".
   Every action still needs the same approval path. Agents can't edit this list,
   and the dashboard shows it read-only.
3. **Per-department settings namespaces** (`recruitment.*`, `comms.*`, …) in
   `system_settings`, with the existing audit on every change.
4. **Per-department budgets** on task counts and on worker hours per day, so one
   department can't starve another on the single Mac worker.
5. **Dashboard sections** grouped by department. Needs you stays a single queue,
   filterable by department, so nothing waits unseen.

### Departments, first tasks and their risk

| Department | Plausible first tasks | External action risk |
| --- | --- | --- |
| Recruitment | (exists) | Submissions are approval-gated |
| Communications | Classify and draft replies to inbound mail | Sending, so always approval-gated |
| Project intelligence | Summarise project status from repos and notes | None (read-only) |
| Engineering | Triage issues, propose fixes as branches | Pushes and merges; branch-only, a human merges |
| Business development | Research prospects and draft outreach | Unsolicited contact; draft-only, per-message approval |
| Client operations | Track deliverables and deadlines | Client contact; draft-only |

### What must not change

- PostgreSQL stays authoritative.
- No agent grants itself or another agent authority.
- External actions are never marked done because a button was clicked.
- Irreversible actions are never retried blindly.
- No paid model API becomes mandatory.

---

## Decisions for you

- **D1: Auto-activation of verified boards.** Today a recruiter's verified
  suggestion starts being read immediately. Choose one:
  - (a) keep it, under the caps above; or
  - (b) every new source waits as `proposed` until you approve it.

  My recommendation is (a), because reading a documented public board is
  low-risk and the caps bound it. Choose (b) if you want every new source in
  front of you.
- **D2: Alert senders.** Which alert emails you subscribe to, so their parsers
  can be built from real examples. This is only needed after Gmail is
  connected.
- **D3: Discovery schedule.** Weekly by default. It stays off until you enable
  it.
