#!/usr/bin/env bash
# Build the worker and install it as a launchd agent that starts at login and
# restarts on crash. The bundle is copied out of the repo so launchd never
# needs macOS privacy permission for ~/Downloads.
#
#   WORKER_API_URL=https://<railway-domain> npm run worker:install
set -euo pipefail

LABEL="com.recruitment-agency.worker"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="$HOME/Library/Application Support/recruitment-agency"
LOG_DIR="$HOME/Library/Logs/recruitment-agency"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
NODE_BIN="$(command -v node)"
API_URL="${WORKER_API_URL:?Set WORKER_API_URL to the Railway API URL}"
NAME="${WORKER_NAME:-walid-mac}"

if ! /usr/bin/security find-generic-password -s recruitment-agency-worker-token -a "$NAME" >/dev/null 2>&1; then
  echo "No worker token in the Keychain for '$NAME'. Run: WORKER_API_URL=$API_URL npm run worker:register" >&2
  exit 1
fi

echo "Building worker…"
(cd "$ROOT" && npm run build -w @ra/local-worker >/dev/null)
mkdir -p "$APP_DIR" "$LOG_DIR" "$HOME/Library/LaunchAgents"
cp "$ROOT/apps/local-worker/dist/worker.js" "$ROOT/apps/local-worker/dist/worker.js.map" "$APP_DIR/"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>--enable-source-maps</string>
    <string>$APP_DIR/worker.js</string>
  </array>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>WORKER_API_URL</key><string>$API_URL</string>
    <key>WORKER_NAME</key><string>$NAME</string>
    <key>HOME</key><string>$HOME</string>
    <key>PATH</key><string>$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>$LOG_DIR/worker.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/worker.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# bootout returns before teardown finishes; bootstrapping too early fails
# with "Input/output error".
for _ in $(seq 1 50); do
  launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break
  sleep 0.2
done
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
echo "Installed $LABEL. Logs: $LOG_DIR/worker.log"
launchctl print "gui/$(id -u)/$LABEL" | grep -E "state|pid" | head -3
