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

The worker has no database credentials: it talks only to the API over HTTPS with
its bearer token. Nothing secret is ever sent to the browser; the dashboard only
holds an httpOnly session cookie.

## Paid-API protection

- The worker spawns `claude` with a whitelisted environment — `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN` and cloud-provider flags are never passed (Claude Code
  documents that an API key always wins over the subscription in `-p` mode).
- Each run's `init` event reports its auth source; any value other than the
  allowed subscription sources kills the run immediately and records an
  `auth_error`. Covered by a test that sets `ANTHROPIC_API_KEY` in the parent.
- The Railway API never calls Anthropic.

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
