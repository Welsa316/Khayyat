#!/usr/bin/env bash
# Store a Claude subscription token (from `claude setup-token`) in the macOS
# Keychain for the worker. The token is read silently and never written to disk.
#
#   claude setup-token          # opens the browser; prints a one-year token
#   npm run worker:token        # paste it here
set -euo pipefail
SERVICE="recruitment-agency-claude-oauth-token"
read -r -s -p "Paste the token from 'claude setup-token': " TOKEN
echo
if [[ -z "${TOKEN}" ]]; then
  echo "No token entered." >&2
  exit 1
fi
/usr/bin/security add-generic-password -U -s "$SERVICE" -a "$USER" -l "Claude subscription token (recruitment agency worker)" -w "$TOKEN"
unset TOKEN
echo "Stored in the login Keychain ($SERVICE/$USER). Restart the worker: npm run worker:install"
