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

### What exists, and what production showed

- `employer_scouting` runs every Monday at 05:30. Each category's recruiter
  agent suggests up to 20 employers, and the worker tries to verify a public
  board for each one: Greenhouse, Lever, Ashby, SmartRecruiters, Workable, or
  schema.org `JobPosting` markup on the employer's own careers page.
- **In five runs it activated nothing.** All 42 live sources come from the
  earlier job search. Of the 47 suggestions:
  - 37 had no careers URL;
  - 11 were the model's working-out rather than an employer ("Folgers? no -
    Zatarain's", "Textron? placeholder");
  - the rest were local employers on platforms the agency can't read.

  The employers you target (hospitals, universities, government, banks,
  energy) hire through Workday, Taleo, iCIMS and NEOGOV, not the startup ATSs
  above. **That, not lead generation, is the throughput limit** (decision D4).
- Only 1 known employer lacks a source, so "employers already known" is not a
  useful lead source yet. Job-alert emails (section 2) are the factual lead
  source worth building.

### Built (December 15)

- **Caps on automatic activation** (decision D1 = keep auto-activation):
  - at most 10 sources switched on automatically per rolling week;
  - none at all once 400 sources are enabled.

  A verified board over the cap waits as `proposed`, with the reason in its
  note.
- **Junk suggestions are dropped.** A name carrying the model's working-out
  (`?`, "placeholder", "…", "no -") never reaches the watchlist. Checked
  against all 47 real suggestions: the 11 junk names are rejected and every
  real employer name passes.
- **robots.txt is now checked** before reading a careers page during
  verification. The research fetcher already did this; verification didn't.
- **An idle-source check runs with the Sunday weekly review.** It needs no
  model. An enabled source older than 60 days that has listed no in-scope role
  in 60 days gets one low-priority proposal to pause it. Nothing is paused
  automatically, and after a dismissal it stays quiet for 90 days.
- **Each scouting task now reports** suggested, added, activated, capped and
  rejected-as-implausible counts.

### Safeguards kept

- **No fabricated qualifications.** Discovery never touches candidate facts.
- **No submissions.** A source is read-only. Its submission policy stays
  `review_required` through `source_policies`, whatever discovery does.
- **No prohibited scraping.** Only documented public board APIs, and job markup on the employer's own site where robots.txt allows reading it.
- **No duplicates.** The existing unique keys cover employers and boards. Jobs
  already dedupe across sources by canonical key.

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

### Prepared (December 15)

- **`packages/shared/src/departments.ts`** declares the six departments, with
  recruitment the only active one. For each it records:
  - the task kinds it owns;
  - the external actions it may *request*, each with its gate: read-only
    within caps, draft only, or per-action approval;
  - what it may never do.

  It is code, so no agent, setting or dashboard action can widen it.
- **A planned department owns no task kinds and may request nothing.** Its
  likely first tasks are listed for planning only, and they grant nothing.
- **The queue enforces it.** `createTask` refuses any task kind that isn't
  owned by exactly one active department. Every task in the system is created
  through `createTask`.
- **Tests:**
  - every task kind has exactly one department;
  - only recruitment is active;
  - planned departments own nothing;
  - submissions stay behind per-action approval;
  - the queue refuses unowned work.

  Mutation checks: 4 of 4 red.

### What to add when a second department starts

1. **Move its task kinds into its entry** in `departments.ts` and set it to
   `active`. That is one reviewed code change, and the queue starts accepting
   its work.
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

- **D1: decided.** Keep auto-activation, under the caps above.
- **Federal roles: decided.** Not wanted, so there is no USAJOBS source.
- **D2: Alert senders.** Which alert emails you subscribe to, so their parsers
  can be built from real examples. This is only needed after Gmail is
  connected.
- **D3: decided.** Scouting already runs weekly; nothing new to schedule.
- **D4: Platforms local employers use.** Workday, Taleo, iCIMS and NEOGOV
  careers sites have no documented public job API. Reading them would mean
  calling the endpoints behind their public career sites, which is closer to
  scraping and needs a check of each platform's terms. I have not built this.
  Two options:
  - **USAJOBS**, which has an official, free API (it needs a key you request).
    It is a clean fit for federal roles.
  - A per-employer review of whether each careers site publishes
    `JobPosting` markup, which is already allowed.
