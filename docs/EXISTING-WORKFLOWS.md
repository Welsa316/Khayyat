# Existing workflows — inspection and migration notes

Inspected read-only on 2026-11-11. Nothing was disabled, edited or deleted.

## Claude scheduled tasks

The Code tab's scheduled-tasks tool reports **no scheduled tasks**. The task
definitions live as Cowork/desktop task files under `~/Claude/Scheduled/`:

| Folder | Purpose | Relation to this platform |
| --- | --- | --- |
| `daily-job-search-prep` | 06:00 daily: Handshake inbox, backlog, gated discovery, packet prep | Replaced over time by the daily discovery run (07:15, so the two never compete for the same usage window). Keep running until Phase 2 covers inbox and backlog. |
| `laptop-open-apply-run`, `laptop-open-apply-run-2` | Manually triggered: submits applications via logged-in Chrome | **Not** replicated. Phase 1 never submits. Phase 2 can hand prepared packets to this human-started run. |
| `daily-freelance-outreach-drafts`, `finance-snapshot-email`, `servlyy-*` | Unrelated to the job search | Untouched. |

Whether those task files are still scheduled in the desktop app could not be
confirmed from here (the tool that lists them returned none). Check the app's
Scheduled view before relying on either assumption.

## Reused

- **Candidate Truth File** — `~/Documents/JobSearch/_source-of-truth/` is the
  canonical source, imported verbatim and parsed into structured records
  (`WALID-CAREER-SOURCE-OF-TRUTH.md`, the three master resumes, the ATS rules, the
  operating manual) plus `APPLICATION-PREFERENCES.md`. The copies in `~/Downloads`
  are older and were **not** used.
- **Rules** — the category standards, pay floors (including the medical-gated
  $18/hr floor and the $50k/$60k relocation floors), part-time-with-medical
  parity, interaction-load scale, technical-only role scope, tiering, the
  staffing-mill/aggregator skip list and the class-year gate are encoded in
  `migrations/002_reference_data.sql`, the agent prompts and the guard rails.
- **Employer research** — 42 public ATS boards (Greenhouse, Lever, Ashby) were
  harvested from the 94 dated `job-search-*` folders and seeded as discovery
  sources. One (Instabase) has since left Greenhouse and is flagged by the system.

## Not yet migrated (needed for Phase 2)

- **Submission history** — the `SUBMISSION-LOG` files in the dated folders are the
  record of ~a dozen real submissions and ~666 prepped roles. Importing them as
  historical applications will let the duplicate guard also cover roles applied
  to before this platform existed. Needs a parser for that log format.
- **Handshake** — the primary source in the old workflow, read through Walid's
  signed-in Chrome. It has no public API; Phase 2 should keep it as a
  human-present, browser-assisted source (Claude in Chrome), not automation.
- **Indeed connector** — usable only from a claude.ai-authenticated session
  (a `setup-token` token "can only make model requests", no connectors).
- **Open packets** — prepared-but-unsubmitted packets in recent folders are the
  real backlog; import them as `ready_for_review` applications with their
  documents as `document_versions`.
