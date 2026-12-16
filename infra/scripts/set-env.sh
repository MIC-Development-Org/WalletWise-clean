#!/usr/bin/env bash
# Reads KEY=VALUE lines on stdin and sets them in /opt/walletwise/.env. Blank values are ignored.
# The deploy uses it to pass Google credentials from GitHub secrets without ever putting them in git.
set -euo pipefail
cd /opt/walletwise
while IFS= read -r line; do
  key="${line%%=*}"; val="${line#*=}"
  [ -n "$key" ] && [ -n "$val" ] || continue
  case "$key" in GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|GOOGLE_REDIRECT_URI|WEB_APP_URL|MAIL_FROM) ;; *) echo "not allowed: $key" >&2; exit 1 ;; esac
  grep -v "^${key}=" .env > .env.tmp || true
  printf '%s=%s\n' "$key" "$val" >> .env.tmp
  mv .env.tmp .env
done
chmod 600 .env
set -a; . ./.env; set +a
# The callback address follows the API host unless it was set by hand.
if [ -n "${GOOGLE_CLIENT_ID:-}" ] && [ -z "${GOOGLE_REDIRECT_URI:-}" ]; then
  printf 'GOOGLE_REDIRECT_URI=https://%s/api/v1/gmail/callback\n' "$API_HOST" >> .env
fi
