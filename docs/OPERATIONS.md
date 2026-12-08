# Operations

Everything below runs from the repository root on the Mac.

## One-time setup

### 1. Railway (already provisioned)

Project `recruitment-agency` in the workspace "Walid Elsayed's Projects":
service `api` (dashboard + API) and `Postgres`. Service variables on `api`:
`DATABASE_URL=${{Postgres.DATABASE_URL}}`, `SESSION_SECRET`,
`ADMIN_PASSWORD_HASH`, `APP_TIMEZONE=America/Chicago`. Do **not** set `NODE_ENV`
as a variable — it would make the build skip devDependencies; production mode is
set in the start command (`railway.json`).

Deploy after changes:

```sh
railway up --service api --ci
```

Migrations run automatically when the API boots.

> `railway.json` (Config as Code) stops working on **2026-12-01**. Migrate with
> `npm install -D railway` then `railway config migrate --apply --variables unmanaged`,
> `railway config migrate cutover`, `railway config apply`. This needs the `railway`
> npm package, which was not installed without your approval.

### 2. Dashboard password

Stored only in your Keychain:

```sh
security find-generic-password -s recruitment-agency-dashboard -w
```

To change it: `printf '%s' 'new-password' | npm run hash-password -w @ra/api`, then
`railway variable set --service api --stdin ADMIN_PASSWORD_HASH` with the hash.

### 3. Candidate Truth File

```sh
API_URL=https://<railway-domain> npm run candidate:import
```

The script reads `~/Documents/JobSearch/_source-of-truth` (and
`APPLICATION-PREFERENCES.md`), signs in with the dashboard password from your
Keychain, and posts the documents over HTTPS. The Railway database has no public
endpoint and none is needed. Re-run whenever those files change: documents are
versioned by sha256 and unchanged files are skipped; knockout facts you corrected
in the dashboard are never overwritten.

### 4. Claude authentication on the Mac (required for agents)

Agents need the Claude CLI on this Mac signed in to the Max subscription. Pick one:

- **Long-lived token (recommended for launchd):**
  ```sh
  claude setup-token        # opens the browser; prints a one-year token
  npm run worker:token      # paste it; stored in the Keychain, never on disk
  ```
  setup-token prints the token wrapped over two lines; paste both (the script
  asks for the rest of a short paste and verifies the token with one tiny call).
- **Normal login:** run `claude` once and `/login`.

Check: `claude auth status` (worker logs and the System page show the method).
Until Claude is authenticated the worker only runs deterministic discovery and
the dashboard shows a high-priority "Needs you" item.

### 5. Register and install the worker

```sh
export WORKER_API_URL=https://<railway-domain>
npm run worker:register     # signs in with the dashboard password; token → Keychain
npm run worker:install      # builds, copies to ~/Library/Application Support, loads launchd
```

The launchd agent (`com.recruitment-agency.worker`) starts at login, restarts on
crash (30 s throttle) and gets 20 s to release its tasks on stop.

## Day to day

| Task | How |
| --- | --- |
| Daily run | Automatic at 07:15 Central (Scheduling page to change) |
| Run now | Overview → "Run discovery now" |
| Worker logs | `tail -f ~/Library/Logs/recruitment-agency/worker.log` |
| Restart worker | `launchctl kickstart -k gui/$(id -u)/com.recruitment-agency.worker` |
| Stop worker | `npm run worker:uninstall` |
| API logs | `railway logs --service api` |
| Retry a failed task | Activity → run → Retry (while the run is in progress) |

## What happens when…

- **The Mac sleeps or restarts mid-task.** The lease expires (or the restarted
  worker hands it back at startup) and the task is requeued without spending an
  attempt, up to `max_lease_expiries` times. A submission is never requeued: it
  becomes "submission unverified" for you to reconcile. The worker keeps the Mac
  awake (`caffeinate`) only while tasks run; a closed lid still sleeps it.
- **A Claude usage limit is hit.** The task is deferred to the reset time with its
  attempt refunded; that scope (everything, or one model family) pauses; discovery
  keeps running; work resumes automatically.
- **Claude is signed out.** Agent tasks defer and the worker stops claiming them; a
  high-priority action explains the fix; it resolves itself on the next successful
  agent run.
- **A job board moves ATS.** After three failed fetches a low-priority action
  suggests updating or disabling the source.
- **A run stalls for 20 h** (worker offline). It is failed, its open tasks are
  cancelled and a high-priority action is opened.

## The production line (Phase 2)

| Task | How |
| --- | --- |
| See every application | Pipeline (Kanban); open a card for documents, QA findings, the form plan and history |
| Answer form questions | Application page → Form plan; then mark the "questions" action done |
| Prepare a form in the browser | Application page → "Approve browser preparation" (per application). A Chrome window with the agency's own profile opens on the Mac, fills the verified answers, attaches the PDFs and stops before Submit |
| Submit | Yourself, in that window or on the employer's site. Then "Record submission" with the confirmation; without evidence it stays "submission unverified" |
| Change throughput | Settings → `max_new_applications_per_day`; Team → each agent's daily run limit |
| Fix a wrong fact | Candidate → Verified facts. Packages citing it go back to generation |
| Import a recruiter email | Communications → paste it; it is classified and linked; drafts are never sent |

## Autonomy and submission (Phase 3)

| Task | How |
| --- | --- |
| See what the agency may do | Autonomy page: rollout stage (A shadow, B supervised, C allowlisted, D routine), each stage's criteria, policies, the authorization log |
| Advance the rollout | Autonomy → advance, confirm. Refused until the criteria shown are met; stepping back always works |
| Submit an application (stage B) | Command center or application page → Approve submission (names the employer and role). The worker re-fills the form in a visible Chrome window, clicks Submit once and records the confirmation |
| An "unverified" submission | Check your email or the employer's portal, then "Confirm it was received" (with the reference) or "It was not received" |
| Permit unattended submission for a source | Autonomy → policy → "Unattended submission permitted" with the explicit tick (stage C or D only; never the default) |
| Connect Gmail (read-only) | Create a Google Cloud OAuth client (Desktop app, Gmail API enabled), then on the Mac: `GMAIL_CLIENT_ID=… GMAIL_CLIENT_SECRET=… npm run gmail:connect`. The worker then reads recruiting mail every 30 minutes, 06:00–22:00 |
| Interviews | An invitation opens a scheduling action with the reply deadline and a prep package on the application page. Nothing is accepted for you |
| Follow-ups | Drafted after `status_inquiry_after_days`; send them yourself from your mail client |
| Weekly review | Sunday 18:00; Reports page. Recommendations that change rules are labelled "needs your approval" and are applied only by you |
| Notifications | macOS notifications from the worker (urgent ones with a sound); history on the Reports page |
| Wake for the morning run (optional) | `sudo pmset repeat wakeorpoweron MTWRFSU 05:55:00` |

The worker needs Google Chrome and poppler (`brew install poppler`) for PDF
rendering and checks. For tests and demos, `npm start -w @ra/mock-employer`
serves the local mock employer on port 4600.

## Remote agents (Claude and ChatGPT connectors)

| Task | How |
| --- | --- |
| Enable the endpoint | Set `PUBLIC_URL` on the Railway API service to its public https address, redeploy, then Settings → **Accept remote agents** |
| Connect Claude | Claude → Settings → Connectors → Add custom connector, paste the URL from System → Remote agents. Sign-in lands on the consent page; tick the tasks it may run |
| Connect ChatGPT | Needs a plan with custom MCP write tools (Business, Enterprise or Edu at the time of writing; Pro is read-only). Same URL and consent page |
| See or revoke a connection | System → Remote agents. Revoking cuts its tokens at once; a task it held returns to the queue when its lease expires |
| Cut every connection | Settings → turn **Accept remote agents** off |
| Review proposals | Needs you → "Proposal from …"; proposed job sources appear on the watchlist as proposed and are not watched until you approve them |

Remote agents only take the reasoning tasks you allowlist, so the Mac worker is
still needed for discovery fetches, documents, browser work and email.

## Local development

```sh
createdb recruitment_agency_dev && createdb recruitment_agency_test
cp .env.example .env            # fill SESSION_SECRET / ADMIN_PASSWORD_HASH, PORT=3100
npm run dev:api                 # API + orchestrator on :3100
npm run dev:dashboard           # Vite on :5180, proxies /api
npm test                        # 136 tests (local Postgres, fake claude binary, headless Chrome)
npm run typecheck
```
