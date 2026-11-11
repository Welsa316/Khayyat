-- Reference data derived from Walid's own job-search rules
-- (APPLICATION-PREFERENCES.md, ATS-AUTOMATED-SCREENING-RULES.md and the
-- daily-job-search-prep task). Everything here is editable from the dashboard.

-- ---------------------------------------------------------------------------
-- Job categories: separate evaluation standards + configurable compensation
-- ---------------------------------------------------------------------------
-- Comp defaults (all categories): $20/hr floor; $18/hr only with CONFIRMED
-- medical; full-time annual band starts ~$42k; permanent part-time with
-- medical qualifies at ~$25/hr; out-of-state light presence floor $50k;
-- real relocation floor $60k; US-remote unaffected.

INSERT INTO job_categories (
  key, label, description, evaluation_standard, master_resume_label,
  min_hourly_rate, min_hourly_rate_with_medical, min_annual_salary_full_time,
  part_time_min_hourly_with_medical, light_presence_relocation_floor, full_relocation_floor,
  local_only, title_include_patterns, title_exclude_patterns, sort_order
) VALUES
(
  'software_engineering', 'Software engineering',
  'Software engineering of any specialty: full-stack, frontend, backend, web, application development, QA / test automation.',
  $std$Target family SOFTWARE (master resume: MASTER-RESUME-SOFTWARE).
Strongest evidence: full-stack JavaScript/TypeScript, Vue and React, REST APIs, Node/Express, PostgreSQL, auth, Stripe, testing, production deployment (RewardsDesk, SAHA Institute, Venasity frontend work, Campos Muños, Finance Dashboard).
Experience honesty: under ~1 year overall paid professional experience. "1–3 years preferred" is not an automatic disqualifier; a hard requirement for 3+ years of specialized professional experience is.
Class-year gates ("2027 graduate", active enrollment, internships requiring enrollment) are hard disqualifiers — he graduated May 2026.
Competitive SWE roles he is unlikely to win rank below realistic, stable, benefited roles.$std$,
  'MASTER-RESUME-SOFTWARE',
  20, 18, 42000, 25, 50000, 60000, false,
  ARRAY['software engineer', 'software developer', 'web developer', 'engineer in test', 'software', 'developer', 'full stack', 'full-stack', 'fullstack', 'frontend', 'front-end', 'front end',
        'backend', 'back-end', 'back end', 'web engineer', 'application engineer', 'qa engineer', 'quality assurance',
        'test engineer', 'sdet', 'automation engineer', 'programmer', 'engineer i', 'associate engineer',
        'junior engineer', 'new grad', 'early career', 'product engineer', 'ui engineer'],
  ARRAY['senior', 'sr', 'staff', 'principal', 'lead', 'manager', 'director', 'head of', 'architect',
        'vice president', 'chief', 'iii', 'iv', 'intern', 'co-op'],
  10
),
(
  'it_support', 'IT & systems',
  'IT operations, systems and cloud: systems administration, networking, DevOps/cloud, desktop/endpoint, technical support engineering, application support.',
  $std$Target family IT_SYSTEMS (master resume: MASTER-RESUME-IT-SYSTEMS).
Strongest evidence: AWS EC2/VPC/subnets/security groups and a site-to-site IPSec VPN, DNS/domain cutovers, production deployment on Railway/Docker, PostgreSQL systems work, troubleshooting.
INTERACTION LOAD is a constraint, not a preference: continuous help-desk/ticket queues, call-center support, live chat and productivity measured in tickets/calls are HIGH or VERY HIGH. Read the duties, not the title — a "help desk" job that is really imaging, scripting and M365/endpoint administration is LOW/MODERATE. SOC/alert-triage is MODERATE–HIGH; flag the tradeoff.
Knockouts: active clearance (he is a US citizen able to obtain one, holds none), required certifications he lacks, valid driver's license (UNKNOWN — flag, never assume).$std$,
  'MASTER-RESUME-IT-SYSTEMS',
  20, 18, 42000, 25, 50000, 60000, false,
  ARRAY['it', 'information technology', 'systems administrator', 'system administrator', 'sysadmin',
        'network', 'desktop', 'technical support', 'support engineer', 'it analyst', 'cloud', 'devops',
        'infrastructure', 'site reliability', 'endpoint', 'm365', 'microsoft 365', 'application support',
        'field technician', 'it technician', 'it specialist', 'help desk', 'helpdesk', 'noc', 'security analyst',
        'soc analyst', 'systems engineer', 'it support'],
  ARRAY['senior', 'sr', 'staff', 'principal', 'lead', 'manager', 'director', 'head of', 'architect',
        'vice president', 'chief', 'iii', 'iv', 'intern', 'co-op', 'sales'],
  20
),
(
  'business_operations', 'Business analysis & operations',
  'Business, systems and data analysis, implementation, technical operations and associate product roles.',
  $std$Target family IMMEDIATE_STABLE (master resume: MASTER-RESUME-IMMEDIATE-STABLE), with SOFTWARE evidence when the role is technical.
Strongest evidence: B.S. Computer Science (3.85 GPA), paid client work, requirements gathering from nontechnical clients, production responsibility, SQL/PostgreSQL, dashboards and reporting built for real business users (RewardsDesk analytics, CSV exports).
Score stability and employer health insurance above prestige. Sales, account management and quota-carrying roles are out of scope. Customer-facing implementation is in scope when the work itself is technical.$std$,
  'MASTER-RESUME-IMMEDIATE-STABLE',
  20, 18, 42000, 25, 50000, 60000, false,
  ARRAY['business analyst', 'systems analyst', 'data analyst', 'operations analyst', 'reporting analyst',
        'technical analyst', 'implementation', 'solutions analyst', 'product analyst', 'associate product manager',
        'business intelligence', 'bi analyst', 'analytics', 'technical project coordinator', 'operations specialist'],
  ARRAY['senior', 'sr', 'staff', 'principal', 'lead', 'manager', 'director', 'head of', 'architect',
        'vice president', 'chief', 'iii', 'iv', 'intern', 'co-op', 'sales', 'account executive', 'recruiter'],
  30
),
(
  'local_employment', 'Local technical employment',
  'Technical roles physically located in the Kenner / Metairie / New Orleans / Jefferson Parish metro, including stable bridge roles.',
  $std$Target family IMMEDIATE_STABLE (master resume: MASTER-RESUME-IMMEDIATE-STABLE).
Priority order: stability → employer health insurance → realistic hiring odds → compensation → technical career value → prestige. A realistic $24–28/hr permanent local IT role with medical outranks a competitive SWE role he would likely lose.
Permanent full-time W-2 and permanent PART-TIME W-2 with employer health insurance are tied at the top; verify medical eligibility at the offered hours (often gated at 20 or 30 hrs/week — mark LIKELY/VERIFY unless stated).
Technical scope only: never front desk, reception, retail, food service, call center, cashier/teller, warehouse, courier, tutoring or clinical roles. Interaction Load rules still apply.
State the commute honestly when outside the metro (Baton Rouge is ~80 miles each way from Kenner and is not a daily commute).$std$,
  'MASTER-RESUME-IMMEDIATE-STABLE',
  20, 18, 42000, 25, NULL, NULL, true,
  ARRAY['developer', 'software', 'engineer', 'technician', 'analyst', 'it', 'information technology', 'systems',
        'network', 'data', 'web', 'computer', 'technical', 'support specialist', 'database', 'cloud', 'devops',
        'application', 'programmer', 'qa', 'quality assurance'],
  ARRAY['senior', 'sr', 'staff', 'principal', 'director', 'head of', 'vice president', 'chief',
        'nurse', 'physician', 'clinical', 'therapist', 'pharmacy', 'pharmacist', 'driver', 'warehouse', 'cashier', 'teller'],
  40
);

-- ---------------------------------------------------------------------------
-- Staffing-mill and aggregator skip list (APPLICATION-PREFERENCES.md)
-- ---------------------------------------------------------------------------
INSERT INTO employer_exclusions (pattern, kind, reason) VALUES
  ('talenexis', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('vinvast', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('beaconfire', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('baanyan', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('briscent global', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('tech rise solutions', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('cyberhill', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('us hirepro', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('neurohire', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('squoosh', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('nexxaaragroup', 'staffing_mill', 'On the staffing-mill skip list.'),
  ('jobgether', 'aggregator', 'Aggregator reposter — find the direct employer req.'),
  ('remotehunter', 'aggregator', 'Aggregator reposter — find the direct employer req.'),
  ('talenthop', 'aggregator', 'Aggregator reposter — find the direct employer req.'),
  ('jobright', 'aggregator', 'Aggregator reposter — find the direct employer req.'),
  ('hiredbuddy', 'aggregator', 'Aggregator reposter — find the direct employer req.'),
  ('haystack', 'aggregator', 'Aggregator reposter — find the direct employer req.');

-- ---------------------------------------------------------------------------
-- System limits (all editable on the Scheduling page)
-- ---------------------------------------------------------------------------
INSERT INTO system_settings (key, value, description) VALUES
  ('global_max_concurrency', '2', 'Maximum tasks leased at once across all workers.'),
  ('max_triage_jobs_per_run', '40', 'Most new jobs sent to recruiter agents in one workflow run.'),
  ('triage_batch_size', '8', 'Jobs per recruiter-agent call.'),
  ('max_evaluations_per_run', '10', 'Most jobs sent to the eligibility auditor in one workflow run.'),
  ('evaluation_batch_size', '2', 'Jobs per eligibility-auditor call.'),
  ('sources_per_fetch_task', '8', 'Discovery sources fetched per deterministic discovery task.'),
  ('freshness_days', '30', 'Postings older than this (by posted date) are dropped at pre-screen.'),
  ('lease_seconds', '180', 'Task lease length; the worker extends it while a task runs.'),
  ('worker_offline_after_seconds', '150', 'A worker without a heartbeat for this long is shown offline.'),
  ('workflow_stall_hours', '20', 'A running workflow with no progress for this long is failed and flagged.');

-- ---------------------------------------------------------------------------
-- Daily morning operations. 07:15 Central — after the existing 06:00 Claude
-- scheduled task, so the two never compete for the same usage window.
-- ---------------------------------------------------------------------------
INSERT INTO schedules (key, label, workflow_kind, cron_expression, timezone, enabled)
VALUES ('daily-discovery', 'Daily discovery and screening', 'daily_discovery', '15 7 * * *', 'America/Chicago', true);

-- ---------------------------------------------------------------------------
-- Discovery sources: public ATS job boards for employers that already appeared
-- in Walid's previous job-search runs (~/Documents/JobSearch). Public board
-- APIs only — no logins, no scraping of authenticated pages.
-- ---------------------------------------------------------------------------
INSERT INTO discovery_sources (adapter, board_token, display_name, origin) VALUES
  ('greenhouse', 'fleetio', 'Fleetio', 'prior_job_search'),
  ('greenhouse', 'perfectserve', 'PerfectServe', 'prior_job_search'),
  ('greenhouse', 'simplisafe', 'SimpliSafe', 'prior_job_search'),
  ('greenhouse', 'everlaw', 'Everlaw', 'prior_job_search'),
  ('greenhouse', 'singlestore', 'SingleStore', 'prior_job_search'),
  ('greenhouse', 'canonical', 'Canonical', 'prior_job_search'),
  ('greenhouse', 'smartsheet', 'Smartsheet', 'prior_job_search'),
  ('greenhouse', 'tebra', 'Tebra', 'prior_job_search'),
  ('greenhouse', 'intersystems', 'InterSystems', 'prior_job_search'),
  ('greenhouse', 'alarmcom', 'Alarm.com', 'prior_job_search'),
  ('greenhouse', 'idmeuniversityrecruiting', 'ID.me (early career)', 'prior_job_search'),
  ('greenhouse', 'furtherearlycareer', 'Further (early career)', 'prior_job_search'),
  ('greenhouse', 'klaviyocampus', 'Klaviyo (campus)', 'prior_job_search'),
  ('greenhouse', 'sigmacomputing', 'Sigma Computing', 'prior_job_search'),
  ('greenhouse', 'perpay', 'Perpay', 'prior_job_search'),
  ('greenhouse', 'waymark', 'Waymark', 'prior_job_search'),
  ('greenhouse', 'kikoff', 'Kikoff', 'prior_job_search'),
  ('greenhouse', 'instabase', 'Instabase', 'prior_job_search'),
  ('greenhouse', 'eulerity', 'Eulerity', 'prior_job_search'),
  ('greenhouse', 'captivation', 'Captivation', 'prior_job_search'),
  ('greenhouse', 'darkwolfsolutions', 'Dark Wolf Solutions', 'prior_job_search'),
  ('greenhouse', 'trueanomalyinc', 'True Anomaly', 'prior_job_search'),
  ('greenhouse', 'torcrobotics', 'Torc Robotics', 'prior_job_search'),
  ('greenhouse', 'impact', 'impact.com', 'prior_job_search'),
  ('lever', 'veeva', 'Veeva Systems', 'prior_job_search'),
  ('lever', 'steerbridge', 'SteerBridge', 'prior_job_search'),
  ('lever', 'cmgx', 'CMG', 'prior_job_search'),
  ('ashby', 'Authorium', 'Authorium', 'prior_job_search'),
  ('ashby', 'pariveda', 'Pariveda', 'prior_job_search'),
  ('ashby', 'notion', 'Notion', 'prior_job_search'),
  ('ashby', 'Commure', 'Commure', 'prior_job_search'),
  ('ashby', 'chartahealth', 'Charta Health', 'prior_job_search'),
  ('ashby', 'replit', 'Replit', 'prior_job_search'),
  ('ashby', 'quora', 'Quora', 'prior_job_search'),
  ('ashby', 'zip', 'Zip', 'prior_job_search'),
  ('ashby', 'inductive-automation-llc', 'Inductive Automation', 'prior_job_search'),
  ('ashby', 'flowengineering', 'Flow Engineering', 'prior_job_search'),
  ('ashby', 'siftstack', 'Sift', 'prior_job_search'),
  ('ashby', 'crusoe', 'Crusoe', 'prior_job_search'),
  ('ashby', 'retell-ai', 'Retell AI', 'prior_job_search'),
  ('ashby', 'applied', 'Applied', 'prior_job_search'),
  ('ashby', 'radiant-industries', 'Radiant Industries', 'prior_job_search');
