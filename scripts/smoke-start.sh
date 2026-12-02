#!/usr/bin/env bash
# Starts the BUILT server (server/dist) the way production does and waits for /up to answer
# (OK only when its database works). Unit tests run the TypeScript sources, so they cannot catch a bundle
# that never starts: release 0.4.0 deadlocked at start-up ("unsettled top-level await") and only
# the server's installer found it. CI runs this after `npm run build`.
#
#   scripts/smoke-start.sh                                  # the repository's server/dist
#   scripts/smoke-start.sh release/ortho-clinic-X.Y.Z.tar.gz  # the release bundle itself, unpacked
#                                                           # with only its own node_modules
#
# Needs a MariaDB database it may migrate (DB_* variables, default ortho_clinic_test as clinic/clinic).
# Never point it at real data: it runs migrations.
set -euo pipefail
UNPACKED=""
if [[ -n "${1:-}" ]]; then
  UNPACKED="$(mktemp -d)"
  tar -xzf "$1" -C "$UNPACKED" --strip-components=1
  cd "$UNPACKED/server"
else
  cd "$(dirname "$0")/../server"
fi
PORT="${SMOKE_PORT:-3390}"
LOG="$(mktemp)"
NODE_ENV=production ENV_FILE=/dev/null RUN_WORKER=false \
  APP_KEY="base64:$(head -c 32 /dev/urandom | base64)" APP_URL="http://127.0.0.1:$PORT" PORT="$PORT" \
  DB_HOST="${DB_HOST:-127.0.0.1}" DB_DATABASE="${DB_DATABASE:-ortho_clinic_test}" DB_USERNAME="${DB_USERNAME:-clinic}" DB_PASSWORD="${DB_PASSWORD:-clinic}" \
  SMS_DRIVER=off PAYMENT_DRIVER=zarinpal \
  node dist/main.js >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -f "$LOG"; [[ -z "$UNPACKED" ]] || rm -rf "$UNPACKED"' EXIT
for _ in $(seq 1 60); do
  if ! kill -0 $PID 2>/dev/null; then echo "The built server exited:"; cat "$LOG"; exit 1; fi
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/up" 2>/dev/null; then
    echo "The built server started and answers /up."
    exit 0
  fi
  sleep 1
done
echo "The built server did not answer within 60 s:"; cat "$LOG"; exit 1
