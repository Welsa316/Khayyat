#!/usr/bin/env bash
# Store a Claude subscription token (from `claude setup-token`) in the macOS
# Keychain for the worker. The token is read silently and never written to disk.
#
#   claude setup-token          # opens the browser; prints a one-year token
#   npm run worker:token        # paste it here
#
# setup-token prints the token wrapped across two lines in a narrow terminal;
# a single-line read would store only the first half. Whitespace is stripped
# and a short paste prompts for the rest.
set -euo pipefail
SERVICE="recruitment-agency-claude-oauth-token"
MIN_LENGTH=80

read -r -s -p "Paste the token from 'claude setup-token': " TOKEN
echo
TOKEN="${TOKEN//[[:space:]]/}"
while [[ -n "${TOKEN}" && ${#TOKEN} -lt ${MIN_LENGTH} ]]; do
  read -r -s -p "Only ${#TOKEN} characters so far — it probably wrapped onto a second line. Paste the rest (or press Enter to stop): " REST
  echo
  REST="${REST//[[:space:]]/}"
  [[ -z "${REST}" ]] && break
  TOKEN="${TOKEN}${REST}"
done
if [[ -z "${TOKEN}" ]]; then
  echo "No token entered." >&2
  exit 1
fi
if [[ ${#TOKEN} -lt ${MIN_LENGTH} ]]; then
  echo "That is only ${#TOKEN} characters — a setup-token token is longer. Nothing was stored." >&2
  exit 1
fi
/usr/bin/security add-generic-password -U -s "$SERVICE" -a "$USER" -l "Claude subscription token (recruitment agency worker)" -w "$TOKEN"
echo "Stored ${#TOKEN} characters in the login Keychain ($SERVICE/$USER)."
unset TOKEN REST
echo "Checking it with one tiny Claude call…"
npx tsx scripts/check-claude.ts haiku
