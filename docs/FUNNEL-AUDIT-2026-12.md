# Funnel audit: every in-scope job, December 8, 2026

Read-only queries against production on 2026-12-08. "In scope" means the job passed the deterministic prescreen; test fixtures are excluded.

## Correction to the December 8 audit

The audit said 33 jobs were in scope and only 6 received an eligibility audit. That compared numbers from different places. The 33 is the sum of the per-run "new jobs in scope" figure, and the 6 counts audits attributed to scheduled runs. Joined job by job, the real picture is:

- **150 jobs passed the prescreen since the platform started**: 118 in the first backfill on Nov 11 and 32 after it.
- **Every one of the 150 was triaged.** No job is waiting in the queue.
- **123 were rejected at triage. 27 advanced, and all 27 got an eligibility audit.**
- Of the 32 jobs found after the backfill, **27 were rejected at triage and 5 advanced. All 5 were audited. None became an application.**

Throughput is limited by how many roles come in, and by the triage and shortlist rules. It is not limited by queue capacity.

## Triage rejection reasons (all 123)

Each job's reason was grouped by keyword. Every individual reason is stored in `job_triage_decisions.reason`.

| Reason | Jobs |
|---|---|
| Experience above early-career | 101 |
| Other | 6 |
| Customer support / help desk | 5 |
| Not a software/technical role | 5 |
| Class-year or student gate | 4 |
| Outside the US | 2 |

## The 32 jobs found after the Nov 11 backfill, one by one

| First seen | Employer | Title | Outcome | Recorded reason |
|---|---|---|---|---|
| 11-13 | Commure | Software Engineer, Claims & AI Billing | Rejected at triage | Software Engineer II role with a hard requirement of 2+ years professional production experience, which Walid (under ~1 year paid) lacks; it |
| 11-13 | Commure | Software Engineer, Autonomous Revenue Operations | Rejected at triage | Requires 2+ years of professional software development experience plus Python/Go backend, Kubernetes and architecture-level experience, whic |
| 11-14 | impact.com | Cloud Operations Engineer | Rejected at triage | Senior cloud/data-platform role requiring 5+ years infrastructure and 5+ years Linux administration, far beyond an early-career candidate, a |
| 11-14 | SteerBridge | Network Operations Center - Security Engineer | Advanced, audited | The posting text has only company boilerplate and benefits, with no duties or requirements. A NOC security engineer role may need clearance |
| 11-18 | Crusoe | Mechanical Engineer I | Rejected at triage | Mechanical engineering design role (3D modeling, SolidWorks, onsite in Colorado), not a software role. |
| 11-18 | Radiant Industries | Integration & Test Engineer II | Rejected at triage | Hardware integration/test role for nuclear reactors requiring a mechanical/aerospace/electrical engineering degree and 2+ years of professio |
| 11-18 | SingleStore | Software Engineer | Rejected at triage | Role is based in Portugal (Lisbon, 'if you're based in Portugal'), outside the US, and asks for ~2–4 years of backend experience in Go/Pytho |
| 11-19 | Replit | Business Operations Analyst | Rejected at triage | Posting hard-requires 4 years of professional analyst/consultant experience plus a Finance/Business degree and a heavy BigQuery/regression a |
| 11-20 | Inductive Automation | Quality Assurance Engineer II - (Security, Remote) | Rejected at triage | QA Engineer II (security testing) hard-requires 2+ years in a software testing role or Ignition development (or 4 years related experience), |
| 11-20 | Notion | Software Engineer, Collections Infra | Advanced, audited | Backend role with no stated minimum years of experience, JS/TS aligned, and a salary range; it's hybrid in San Francisco, so relocation and |
| 11-20 | Smartsheet | Technical Support Specialist II (Remote Eligible - Costa Ric | Rejected at triage | Role is restricted to residents of Costa Rica (outside the US) and is a customer-facing support role handling email, phone and chat, so inte |
| 11-20 | Torc Robotics | Autonomy Software Integration Engineer II | Rejected at triage | Onsite in Fort Worth and hard-requires a Bachelor's plus 4+ years (or a Master's plus 1+ year) of relevant experience, with C++/Linux/Bazel |
| 11-20 | True Anomaly | Supply Chain Data Analyst | Rejected at triage | Senior, lead-level supply chain analyst role with a hard 5+ years of supply chain/ERP experience requirement, far beyond an early-career can |
| 11-21 | Applied | Workplace Front End Coordinator | Rejected at triage | Despite 'Front End' in the title, this is an onsite workplace/facilities hospitality coordinator role, not a technical role, and it requires |
| 11-21 | Applied | Capacity Planning and Analytics Coordinator | Rejected at triage | This is an onsite workplace/facilities space-planning coordinator role that isn't technical. It requires 3–5 years of space planning, workpl |
| 11-21 | Further Early Career Opportuni | Graduate Program: Entry Level Developer 2027 | Rejected at triage | Graduate program requires a bachelor's completed between Fall 2026 and Spring 2027 (2027 class-year gate), and Walid graduated May 2026. |
| 11-21 | Further Early Career Opportuni | Graduate Program: Entry Level Analytics Developer 2027 | Rejected at triage | Graduate program requires a bachelor's completed between Fall 2026 and Spring 2027 (2027 class-year gate), and Walid graduated May 2026. |
| 11-24 | Inductive Automation | Software Solutions Engineer I (Hybrid) | Rejected at triage | Primary function is phone/email customer support casework (customers call when something breaks), making it a very high interaction load sup |
| 11-24 | SimpliSafe | IS&T Engineer I | Rejected at triage | This is an on-site IT help desk role (ticket triage, hardware and cable work) on an overnight shift. It isn't a software engineering role, a |
| 11-24 | Smartsheet | Employee Data Analyst (Hybrid Eligible - Costa Rica) | Rejected at triage | The role is based in San Jose, Costa Rica (hybrid, onsite twice a week), so it is outside the US and not remote-eligible for a US-based cand |
| 11-24 | Smartsheet | Software Engineer II, AI Experience (Remote Eligible) | Rejected at triage | The posting requires 2–4 years of professional software engineering plus 1+ years of production LLM work. It is a mid-level (Engineer II) ro |
| 11-26 | Everlaw | AI Automation Engineer | Rejected at triage | Senior DevOps/infrastructure role requiring 10+ years of systems engineering experience, far beyond an early-career candidate. |
| 11-26 | Eulerity | Big Data Analyst [Finance] | Rejected at triage | This is a part-time, in-person finance internship in New York. It is gated to students graduating December 2027 (May 2027 or later considere |
| 11-26 | Kikoff | Product Operations Specialist | Advanced, audited | This is an early-career product operations role that asks for 0–2 years of experience, and internships, projects and coursework count. The d |
| 11-28 | Veeva Systems | Associate Software Engineer - 2027 Start Dates | Advanced, audited | Entry-level new-grad Engineering Development Program (0-2 years experience, React/TypeScript front end) with benefits and stated pay. The '2 |
| 12-02 | Inductive Automation | Software Support Supervisor (Hybrid) | Rejected at triage | This is a supervisory role that manages support engineers. It requires 1+ years in a technical role plus 1+ years in technical leadership, a |
| 12-02 | Applied | Systems Engineer - Robotics | Rejected at triage | Robotics/autonomy systems engineering role (not IT support) requiring an MS/PhD, 5 years of multi-agent autonomy experience, C++/Python and |
| 12-03 | Tebra | Associate Risk Operations Analyst | Rejected at triage | Despite the 'Associate' title, it is a non-technical payments risk/fraud underwriting role that states a minimum of 3 years of merchant unde |
| 12-04 | Zip | Payment Operations Specialist | Rejected at triage | Primary function is customer support (Zendesk queues, SLAs, support calls) with a hard requirement of 5+ years in customer service with paym |
| 12-04 | Notion | Software Engineer, Trust & Safety | Rejected at triage | The posting hard-requires 3+ years of software engineering experience. It also requires hands-on fraud and abuse detection expertise, and th |
| 12-04 | SteerBridge | EUD Infrastructure & Readiness Practitioner | Advanced, audited | Technical operations/logistics coordination for VA EHRM end-user device readiness, not a ticket-queue role (moderate interaction), with no s |
| 12-05 | Commure | Clinical Implementation Specialist | Rejected at triage | The role asks for an experienced hire with 3+ years, team leadership, C-level relationship ownership and 50-75% travel, which is well beyond |

## The 5 post-backfill jobs that were audited

| Job | Audit verdict | Score | Routing | Tier | Why no application |
|---|---|---|---|---|---|
| SteerBridge, Network Operations Center - Security Engineer | needs_research | 50 | archive | none | Posting had no requirements text; scored below the 70 threshold |
| Notion, Software Engineer, Collections Infra | stretch | 63 | archive | C | Below the 70 secondary threshold |
| Kikoff, Product Operations Specialist | qualified | 71 | secondary | C | **Tier C is excluded from the shortlist** (`isShortlisted` admits tiers S, A and B only), even though it scored above 70 |
| Veeva Systems, Associate Software Engineer - 2027 Start Dates | needs_research | 73 | secondary | none | **`needs_research` never reaches the shortlist**, and nothing performs that research |
| SteerBridge, EUD Infrastructure & Readiness Practitioner | not_qualified | 73 | rejected | none | Hard disqualifier |

## Earlier jobs worth a decision

- **Quora, Full Stack Software Engineer, New Grad (tier A, qualified, active).** The audit predates Phase 2 scoring, so it has no score or routing. Applications only open for routed evaluations, so this one has been stuck since Nov 11 behind an open "Verify before applying" action. Re-running the eligibility audit would give it a score.
- **Canonical, Graduate Software Engineer (stretch, 73, tier C).** Excluded by the same tier rule as Kikoff.

## Decisions for Walid

1. Should tier C jobs at or above the secondary threshold (70) be shortlisted? That would add Kikoff and Canonical today.
2. Should a `needs_research` verdict at or above the threshold open a "verify" action instead of stopping silently? That would add Veeva 2027.
3. Should the Quora job be re-audited so it gets a score and routing? That costs one Opus run.
