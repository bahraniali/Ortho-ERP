#!/usr/bin/env bash
# Restore drill (owner's scenario S9, decisions/0028): proves the newest backup can be restored.
# Loads the latest db-*.sql.gz into a scratch database, checks with the app (`drill-check`) that the
# tables are there and that patient fields open with this server's APP_KEY, checks that the files
# archive reads and that the env-* copy carries the same APP_KEY, then drops the scratch database.
# Nothing live is touched. Prints a report; exit code 1 when the backup is not usable.
#   sudo ortho-clinic-restore-drill            (newest backup)
#   sudo ortho-clinic-restore-drill <stamp>    (e.g. 20261025-033000-nightly)
set -euo pipefail
BASE="${BASE:-/srv/ortho-clinic}"
CLI="${CLI:-/usr/local/sbin/ortho-clinic-cli}"
SHARED=$BASE/shared
DEST=$BASE/backups
[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
env_get() { sed -n "s/^$1=//p" "$2" | tail -n1 | tr -d '"'; }

if [[ -n "${1:-}" ]]; then DB_FILE="$DEST/db-$1.sql.gz"; else DB_FILE="$(ls -1t "$DEST"/db-*.sql.gz 2>/dev/null | head -n1 || true)"; fi
[[ -n "$DB_FILE" && -f "$DB_FILE" ]] || { echo "No database backup found in $DEST." >&2; exit 1; }
STAMP="$(basename "$DB_FILE" .sql.gz)"; STAMP="${STAMP#db-}"
FILES="$DEST/files-$STAMP.tar.gz"
ENVCOPY="$DEST/env-$STAMP"

DB_NAME="$(env_get DB_DATABASE "$SHARED/.env")"
DB_USER="$(env_get DB_USERNAME "$SHARED/.env")"
DRILL="${DB_NAME}_drill"
FAIL=0
say() { printf '%-28s %s\n' "$1" "$2"; }

cleanup() { mysql -e "DROP DATABASE IF EXISTS \`$DRILL\`" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "Restore drill for backup $STAMP"
mysql -e "DROP DATABASE IF EXISTS \`$DRILL\`; CREATE DATABASE \`$DRILL\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
# The app's own database user may read the scratch copy, from whichever hosts it is defined for.
for host in $(mysql -N -e "SELECT host FROM mysql.user WHERE user='$DB_USER'"); do
  mysql -e "GRANT SELECT ON \`$DRILL\`.* TO '$DB_USER'@'$host'"
done
START=$(date +%s)
gunzip -c "$DB_FILE" | mysql "$DRILL"
say "database loaded" "$(( $(date +%s) - START )) s from $(du -h "$DB_FILE" | cut -f1)"

if "$CLI" drill-check "$DRILL"; then say "records and APP_KEY" "ok"; else say "records and APP_KEY" "FAILED"; FAIL=1; fi
for host in $(mysql -N -e "SELECT host FROM mysql.user WHERE user='$DB_USER'"); do
  mysql -e "REVOKE SELECT ON \`$DRILL\`.* FROM '$DB_USER'@'$host'" >/dev/null 2>&1 || true
done

if [[ -f "$FILES" ]] && N=$(tar -tzf "$FILES" | grep -vc '/$'); then say "patient files archive" "ok, $N files"; else say "patient files archive" "MISSING or unreadable"; FAIL=1; fi
if [[ -f "$ENVCOPY" ]] && [[ "$(env_get APP_KEY "$ENVCOPY")" == "$(env_get APP_KEY "$SHARED/.env")" ]]; then
  say "env copy with APP_KEY" "ok, same key"
else
  say "env copy with APP_KEY" "MISSING or a different key"; FAIL=1
fi

if [[ $FAIL -eq 0 ]]; then echo "Drill passed: this backup can be restored."; else echo "Drill FAILED: see the lines above." >&2; fi
exit $FAIL
