#!/usr/bin/env bash
# Makes (or re-codes) the cloud mirror of one desktop clinic (desktop edition, decisions/0366; operator guide
# docs/operations/cloud-mirror.md):
#
#   sudo bash new-mirror.sh <name> <domain> [port]
#
# A mirror is a separate instance of the cloud app installed by install-clinic.sh (same release in
# /srv/ortho-clinic/current, same Node, same user orthoclinic) with its own database ortho_clinic_m_<name>, its own
# folder /srv/ortho-clinic-mirrors/<name> (config/.env, storage/) and its own service
# ortho-clinic-mirror@<name>. It must be reached over https at <domain> (a reverse proxy to 127.0.0.1:<port>; see
# the guide). The script prints the one-time pairing code (24 hours) the clinic's owner types in «نسخهٔ ابری».
# Running it again for an existing mirror only prints a new code, and only while the mirror holds no clinic yet.
#
# Why the env file lives in the mirror's own folder, owned by the service user: pairing writes the clinic's
# APP_KEY into it and the service restarts (Restart=always), so the mirror opens the clinic's sealed fields and
# files. Never: touch the main cloud app's database, .env, storage or service.
set -euo pipefail

NAME="${1:-}"
DOMAIN="${2:-}"
PORT="${3:-}"
# 23 characters at most: the database user clinic_m_<name> must fit MariaDB's 32, and a cut name could
# collide with another mirror's user (and reset its password). The domain is checked as a host name because it
# goes into the .env file.
if [[ ! "$NAME" =~ ^[a-z0-9][a-z0-9-]{0,22}$ || ! "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$ ]]; then
  echo "Usage: sudo bash new-mirror.sh <name: a-z 0-9 -> <domain> [port]" >&2
  exit 1
fi
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
APP=/srv/ortho-clinic/current/server
NODE=/opt/ortho-clinic-node/bin/node
APP_USER=orthoclinic
ROOT=/srv/ortho-clinic-mirrors
BASE=$ROOT/$NAME
ENV_FILE=$BASE/config/.env
DB_NAME="ortho_clinic_m_${NAME//-/_}"
DB_USER="clinic_m_${NAME//-/_}"
SERVICE="ortho-clinic-mirror@$NAME"

[[ -x $NODE && -f $APP/dist/cli.js ]] || { echo "Ortho Clinic is not installed here (install-clinic.sh first)." >&2; exit 1; }
cli() { sudo -u "$APP_USER" env NODE_ENV=production ENV_FILE="$ENV_FILE" "$NODE" "$APP/dist/cli.js" "$@"; }

if [[ ! -f $ENV_FILE ]]; then
  if [[ -z "$PORT" ]]; then
    PORT=8101
    while ss -Hltn "sport = :$PORT" | grep -q . || grep -rqs "^PORT=$PORT$" $ROOT/*/config/.env; do PORT=$((PORT + 1)); done
  fi
  echo "==> Database $DB_NAME"
  DB_PASS="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"
  mysql <<SQL
CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'localhost';
FLUSH PRIVILEGES;
SQL
  echo "==> Folder $BASE"
  install -d -o "$APP_USER" -g "$APP_USER" -m 0700 "$ROOT" "$BASE" "$BASE/config" "$BASE/storage"
  # APP_KEY here is the mirror's own until pairing replaces it with the clinic's (nothing is sealed before that).
  (umask 077 && cat > "$ENV_FILE" <<ENV
NODE_ENV=production
EDITION=cloud
APP_URL=https://$DOMAIN
APP_KEY=$(head -c 32 /dev/urandom | base64)
HOST=127.0.0.1
PORT=$PORT
TRUST_PROXY=loopback
APP_TIMEZONE=Asia/Tehran
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=$DB_NAME
DB_USERNAME=$DB_USER
DB_PASSWORD=$DB_PASS
STORAGE_DIR=$BASE/storage
RUN_WORKER=true
SMS_DRIVER=off
ENV
  )
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
  chmod 0600 "$ENV_FILE"
  install -m 0644 "$HERE/ortho-clinic-mirror@.service" /etc/systemd/system/ortho-clinic-mirror@.service
  systemctl daemon-reload
  echo "==> Migrations"
  cli migrate
  systemctl enable --now "$SERVICE" >/dev/null
fi

PORT="$(grep '^PORT=' "$ENV_FILE" | cut -d= -f2)"
echo "==> Pairing code"
cli mirror:pair-code
systemctl restart "$SERVICE"
cat <<DONE

Mirror $NAME: service $SERVICE on 127.0.0.1:$PORT, database $DB_NAME, folder $BASE.
Point https://$DOMAIN at http://127.0.0.1:$PORT (Hestia proxy template or an Nginx server block; see
docs/operations/cloud-mirror.md), then give the clinic's owner the address and the code above.
DONE
