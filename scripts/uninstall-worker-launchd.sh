#!/usr/bin/env bash
# Stop and remove the launchd agent. Keychain entries and logs are kept.
set -euo pipefail
LABEL="com.recruitment-agency.worker"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null && echo "Stopped $LABEL." || echo "$LABEL was not loaded."
echo "Remove $HOME/Library/LaunchAgents/$LABEL.plist by hand if you no longer want it installed."
