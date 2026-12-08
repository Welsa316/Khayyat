# Security and privacy

## Secrets — where each one lives

| Secret | Location | Never stored in |
| --- | --- | --- |
| Dashboard password | macOS login Keychain, service `recruitment-agency-dashboard` | repo, Railway, logs |
| `ADMIN_PASSWORD_HASH` (scrypt, N=2¹⁵) | Railway service variable | repo |
| `SESSION_SECRET` (256-bit) | Railway service variable | repo |
| Database credentials | Railway reference variable `${{Postgres.DATABASE_URL}}` | repo, worker, browser |
| Worker token (256-bit) | Mac Keychain, service `recruitment-agency-worker-token`; only its SHA-256 is in the `workers` table | repo, logs |
| Claude subscription token (optional, from `claude setup-token`) | Mac Keychain, service `recruitment-agency-claude-oauth-token` | Railway, database |
| Claude login (if used instead) | Claude Code's own credential store on the Mac | Railway, database |
| Gmail OAuth client and refresh token (`gmail.readonly` only) | Mac Keychain, service `recruitment-agency-gmail` | Railway, database, logs |

The worker has no database credentials: it talks only to the API over HTTPS with
its bearer token. Nothing secret is ever sent to the browser; the dashboard only
holds an httpOnly session cookie.

## Never being charged

The goal is zero charges beyond the plans already paid for. Each layer below is
independent; the last two are settings only Walid can change.

**In the code**

- The worker spawns `claude` with a whitelisted environment — `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN` and cloud-provider flags are never passed (Claude Code
  documents that an API key always wins over the subscription in `-p` mode).
- Fail closed on the auth source: a run's output is accepted only after its
  `init` event proves subscription auth. An API-key source kills the run at
  once; a missing or null source, or no `init` event at all, is refused too.
  Every case records an `auth_error` and is covered by a test.
- A usage limit pauses work until the reset time (attempt refunded); nothing
  retries into paid overage.
- No agent uses Fable (documented as able to bill usage credits on some plans).
- Per-agent daily run limits, a global concurrency cap and at most one running
  workflow bound how much subscription usage a day can consume.
- The Railway API never calls Anthropic. No paid API key exists anywhere.

**Settings to keep off / capped (Walid)**

- claude.ai → Settings → Usage: keep **extra usage** turned off. With it off, a
  usage limit stops work instead of buying more.
- Railway bills by usage, so it cannot be guaranteed free from code. Set a
  **hard usage limit** in the Railway workspace's usage settings at the amount
  already paid for; Railway stops the services instead of charging past it.
  Running the API and Postgres on the Mac instead would make hosting $0, at the
  cost of the dashboard being reachable only while the Mac is on.

## Dashboard

- Single user. scrypt-hashed password; login rate-limited (5 failures / 15 min / IP).
- Session: HMAC-SHA256-signed cookie, `httpOnly`, `Secure` in production,
  `SameSite=Strict`, 7-day expiry.
- CSRF: `SameSite=Strict`, plus every mutating request must be `application/json`
  (forms cannot send it cross-site without a preflight the API never grants),
  plus an `Origin` check.
- Helmet with a strict CSP (`default-src 'self'`, no inline scripts,
  `frame-ancestors 'none'`), HSTS, no `x-powered-by`. `noindex` meta.
- Agent-written report Markdown is HTML-escaped before rendering.

## Agents

- No agent can submit applications, send messages, log in, create accounts, solve
  CAPTCHAs or invent facts — stated in every system prompt and enforced
  structurally: agents have no tools (except the Phase 2 researcher's web search),
  run in an empty temp directory, and their output is only ever data validated
  against a schema. Nothing in the system can submit an application.
- `--safe-mode` keeps the Mac's personal hooks, plugins, skills and MCP servers out
  of agent runs.
- Agents cannot create tasks; only orchestrator code can, under caps.

## Applications, email and the browser (Phase 2)

- Nothing submits an application or sends email. `submitted` requires stored
  evidence (database trigger); agent drafts can never be marked sent (trigger);
  there is no email-sending code.
- Browser preparation runs in a separate Chrome profile per application under
  `~/Library/Application Support/recruitment-agency/browser-profiles`, never
  Walid's own browser profile. It needs Walid's approval per application,
  stops before Submit, and never enters passwords, solves CAPTCHAs or creates
  accounts.
- Sensitive questions are never answered automatically; the API clears any
  such answer a worker sends.
- Generated PDFs are served only to the signed-in dashboard, and to the worker
  only while it leases that application's browser task.

## Authority (Phase 3)

- Rollout stage, submission policies and per-application approvals change only
  through Walid's signed-in routes. The worker's token reaches none of them, and
  no agent output can change them.
- Every grant, revocation, approval and rejection is written to the
  `authorizations` table, which a trigger makes append-only.
- `auto_submit_permitted` cannot be the default, needs an explicit confirmation,
  and the database refuses it without a recorded authorizer. Unattended
  submission never sends a drafted or sensitive answer.
- `gmail:connect` refuses any grant broader than `gmail.readonly`. The reader
  only issues GET requests, with a query limited to recruiting senders.
- Email bodies are untrusted data. Text aimed at an AI is flagged as a security
  concern; nothing in the code acts on message content beyond classification.

## Remote agents (MCP)

- `/mcp` is served only when `PUBLIC_URL` is set, and every token is refused
  while **Accept remote agents** is off (the default). Switching it either way
  is written to the authorization log.
- The tools are narrow: read status and context, claim/renew/complete/fail an
  approved reasoning task, and propose actions or job sources. There is no tool
  that submits, browses, sends email, runs queries or changes a setting, policy
  or permission.
- Each connection is approved by Walid on `/connect/:id`, which creates an
  executor with an explicit task allowlist. Only pure-reasoning kinds can be
  allowlisted; the email-derived ones are opt-in. An external executor can never
  claim beyond its list, and cannot touch a lease it does not hold.
- Results go through the same output validation and result application as the
  Mac worker's. Invalid output is recorded as a validation failure.
- OAuth: registration only for the Claude and ChatGPT callbacks (and localhost);
  client secrets, codes and tokens are stored as SHA-256 hashes; PKCE S256;
  single-use codes; tokens bound to this server's `/mcp` resource; refresh
  tokens rotate, and replaying a rotated one revokes the whole grant. Access
  tokens last an hour.
- The worker API accepts only the local Claude Code worker; a remote agent's
  executor row cannot authenticate there.
- What each task sends to the provider is listed on the consent page. Candidate
  contact details are withheld from the read tools; follow-up drafts (opt-in)
  include them for the signature.

## Discovery compliance

Only public, employer-published job-board APIs (Greenhouse Job Board API, Lever
Postings API, Ashby Posting API). No logins, no authenticated pages, no CAPTCHA
handling, no anti-bot evasion; requests identify themselves and are spaced out.
LinkedIn, Indeed and Handshake are not scraped — see the Phase 2 roadmap for the
compliant options.

## Personal data

- The Candidate Truth File is imported at runtime from
  `~/Documents/JobSearch/_source-of-truth` into the Railway database. No personal
  data is committed to this repository (the GitHub remote is public).
- The repo does contain non-sensitive job-search configuration: category
  standards, pay floors, the metro area and the employer skip list.
- Recruiter agents receive a contact-free candidate snapshot; only the
  eligibility auditor receives the full truth file.
