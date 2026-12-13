#!/usr/bin/env bash
# Creates the secrets the server makes for itself, once: Web Push keys and the key that encrypts Gmail tokens.
# Run by the deploy after the image is pulled. Safe to repeat.
set -euo pipefail
cd /opt/walletwise
set -a; . ./.env; set +a

if ! grep -q '^TOKEN_ENC_KEY=.\+' .env; then
  printf 'TOKEN_ENC_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
  echo "token key created"
fi

if ! grep -q '^VAPID_PUBLIC_KEY=.\+' .env; then
  keys="$(docker run --rm --entrypoint node "$API_IMAGE" -e "const w=require('web-push').generateVAPIDKeys();console.log(w.publicKey+' '+w.privateKey)")"
  pub="${keys%% *}"; priv="${keys##* }"
  sed -i '/^VAPID_PUBLIC_KEY=/d;/^VAPID_PRIVATE_KEY=/d' .env
  printf 'VAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\n' "$pub" "$priv" >> .env
  echo "VAPID keys created"
fi
