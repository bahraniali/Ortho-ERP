#!/usr/bin/env bash
# Blue-green switching for Ortho Clinic (decisions/0379, server design §7.1): two slots on one
# server, ports 3301 and 3302, each a systemd instance (ortho-clinic@<port>) running the release its
# link /srv/ortho-clinic/slots/<port> points at. Nginx sends traffic to the active slot through the
# upstream file /etc/nginx/conf.d/ortho-clinic-upstream.conf; a switch rewrites it and reloads
# Nginx, which drops no connection.
#
#   ortho-clinic-bluegreen deploy <release dir>   migrate, start it in the idle slot, check it, switch, stop the old one
#   ortho-clinic-bluegreen rollback               start the previous slot's release again and switch back
#   ortho-clinic-bluegreen status                 "<active port> <its release> <previous release or ->"
#
# Rules it guarantees:
# - the slot that serves never changes until the new one answered /up three times in a row;
# - migrations run before the new slot starts, while the old one serves: they only add
#   (decisions/0378), so the old release keeps working on the new schema, and a rollback never
#   touches the database;
# - the old slot is stopped after DRAIN_SECONDS but its link is kept, so «برگشت» is a start and a
#   switch, seconds long; the worker's leader lock (decisions/0377) moves with it;
# - exit 0 switched, 2 the new release did not come up (nothing switched, the old slot still
#   serves), 1 anything else.
# Never: delete a release, change the database outside the release's own `cli migrate`, or switch
# to a slot that did not answer.
#
# Run as root by install-clinic.sh and ortho-clinic-update.sh. The tests point BASE, UPSTREAM,
# SYSTEMCTL, NGINX_RELOAD, MIGRATE, DRAIN_SECONDS and HEALTH_SECONDS at stand-ins.
set -euo pipefail
BASE="${BASE:-/srv/ortho-clinic}"
UPSTREAM="${UPSTREAM:-/etc/nginx/conf.d/ortho-clinic-upstream.conf}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"
NGINX_RELOAD="${NGINX_RELOAD:-nginx -t -q && systemctl reload nginx}"
APP_USER="${APP_USER:-orthoclinic}"
NODE="${NODE:-/opt/ortho-clinic-node/bin/node}"
MIGRATE="${MIGRATE:-}"
DRAIN_SECONDS="${DRAIN_SECONDS:-30}"
HEALTH_SECONDS="${HEALTH_SECONDS:-60}"
PORTS=(3301 3302)
STATE="$BASE/active-port"

active_port() { cat "$STATE" 2>/dev/null || true; }
other_port() { if [[ "$1" == "${PORTS[0]}" ]]; then echo "${PORTS[1]}"; else echo "${PORTS[0]}"; fi; }
slot_release() { if [[ -L "$BASE/slots/$1" ]]; then readlink -f "$BASE/slots/$1"; fi; }

healthy() {  # <port>: /up answers three times in a row within HEALTH_SECONDS (a minute)
  local ok=0
  for _ in $(seq 1 "$HEALTH_SECONDS"); do
    if curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$1/up" 2>/dev/null; then
      ok=$((ok + 1)); [[ $ok -ge 3 ]] && return 0
    else ok=0; fi
    sleep 1
  done
  return 1
}

switch_to() {  # <port>: Nginx, the state file and `current` follow the slot
  local tmp
  tmp="$(mktemp "$(dirname "$UPSTREAM")/.ortho-clinic-upstream.XXXXXX")"
  printf '# Written by ortho-clinic-bluegreen (decisions/0379): the slot that serves.\nupstream ortho_clinic {\n\tserver 127.0.0.1:%s;\n\tkeepalive 16;\n}\n' "$1" > "$tmp"
  chmod 0644 "$tmp"
  mv -f "$tmp" "$UPSTREAM"
  bash -c "$NGINX_RELOAD"
  # After a reboot the serving slot is the one that starts.
  $SYSTEMCTL enable --quiet "ortho-clinic@$1"
  echo "$1" > "$STATE.new" && mv -f "$STATE.new" "$STATE"
  ln -sfn "$(slot_release "$1")" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
}

start_slot() {  # <port> <release>: link the slot and (re)start its instance
  install -d -m 0755 "$BASE/slots"
  ln -sfn "$2" "$BASE/slots/$1.new" && mv -T "$BASE/slots/$1.new" "$BASE/slots/$1"
  $SYSTEMCTL restart "ortho-clinic@$1"
}

stop_later() {  # <port>: let requests in flight finish, then stop the instance (its link stays)
  sleep "$DRAIN_SECONDS"
  $SYSTEMCTL disable --quiet "ortho-clinic@$1" || true
  $SYSTEMCTL stop "ortho-clinic@$1" || true
}

migrate() {  # <release>: the release's own migrations, while the active slot still serves
  if [[ -n "$MIGRATE" ]]; then bash -c "$MIGRATE \"\$1\"" _ "$1"; return; fi
  (cd "$1/server" && runuser -u "$APP_USER" -- env NODE_ENV=production ENV_FILE="$BASE/shared/.env" "$NODE" dist/cli.js migrate)
}

deploy() {  # <release dir>
  local release old new
  release="$(readlink -f "$1")"
  [[ -d "$release/server" ]] || { echo "!! $1 is not a release folder." >&2; return 1; }
  old="$(active_port)"
  new="$(other_port "${old:-${PORTS[1]}}")"
  echo "==> Migrations of $(basename "$release")"
  migrate "$release"
  echo "==> Starting it on $new"
  start_slot "$new" "$release"
  if ! healthy "$new"; then
    echo "!! $(basename "$release") did not answer on $new; ${old:+$old keeps serving}" >&2
    $SYSTEMCTL stop "ortho-clinic@$new" || true
    return 2
  fi
  echo "==> Switching to $new"
  switch_to "$new"
  if [[ -n "$old" ]]; then stop_later "$old"; fi
  return 0
}

rollback() {
  local now prev release
  now="$(active_port)"
  [[ -n "$now" ]] || { echo "!! Blue-green is not set up here." >&2; return 1; }
  prev="$(other_port "$now")"
  release="$(slot_release "$prev")"
  [[ -n "$release" && -d "$release" && "$release" != "$(slot_release "$now")" ]] || { echo "!! No previous release to go back to." >&2; return 1; }
  echo "==> Starting $(basename "$release") on $prev"
  $SYSTEMCTL restart "ortho-clinic@$prev"
  healthy "$prev" || { $SYSTEMCTL stop "ortho-clinic@$prev" || true; echo "!! The previous release did not answer; nothing changed." >&2; return 2; }
  switch_to "$prev"
  stop_later "$now"
}

status() {
  local now
  now="$(active_port)"
  [[ -n "$now" ]] || { echo "- - -"; return 0; }
  local prev
  prev="$(slot_release "$(other_port "$now")")"
  if [[ -n "$prev" ]]; then prev="$(basename "$prev")"; else prev=-; fi
  echo "$now $(basename "$(slot_release "$now")") $prev"
}

case "${1:-}" in
  deploy) deploy "${2:?release folder}" ;;
  rollback) rollback ;;
  status) status ;;
  *) echo "Usage: $0 deploy <release dir> | rollback | status" >&2; exit 1 ;;
esac
