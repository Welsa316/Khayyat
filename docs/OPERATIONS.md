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
  worker hands it back at startup) and the task is requeued; the lost attempt
  counts. A task that fails on every attempt opens a "Needs you" item.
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

## Local development

```sh
createdb recruitment_agency_dev && createdb recruitment_agency_test
cp .env.example .env            # fill SESSION_SECRET / ADMIN_PASSWORD_HASH, PORT=3100
npm run dev:api                 # API + orchestrator on :3100
npm run dev:dashboard           # Vite on :5180, proxies /api
npm test                        # 65 tests (local Postgres + fake claude binary)
npm run typecheck
```
