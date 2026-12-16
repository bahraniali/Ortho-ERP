#!/usr/bin/env bash
# Backs up Ortho Clinic into /srv/ortho-clinic/backups (root only):
#   db-<time>.sql.gz      the database (consistent snapshot)
#   files-<time>.tar.gz   shared/storage (patient files, already encrypted with APP_KEY)
#   env-<time>            shared/.env, which holds APP_KEY: without it the database's encrypted
#                         fields and the files cannot be read. Keep a copy off this server.
# Keeps KEEP_DAYS days (default 14). Run by ortho-clinic-backup.timer, or by hand:
#   sudo ortho-clinic-backup [label]
set -euo pipefail
BASE=/srv/ortho-clinic
SHARED=$BASE/shared
DEST=$BASE/backups
KEEP_DAYS="${KEEP_DAYS:-14}"
LABEL="${1:-nightly}"
STAMP="$(date +%Y%m%d-%H%M%S)-$LABEL"
[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
install -d -o root -g root -m 0700 "$DEST"
env_get() { sed -n "s/^$1=//p" "$SHARED/.env" | tail -n1 | tr -d '"'; }
DB_NAME="$(env_get DB_DATABASE)"
DB_USER="$(env_get DB_USERNAME)"
DB_PASS="$(env_get DB_PASSWORD)"
DB_HOST="$(env_get DB_HOST)"
umask 077
CNF="$(mktemp)"
trap 'rm -f "$CNF"' EXIT
printf '[client]\nuser=%s\npassword=%s\nhost=%s\n' "$DB_USER" "$DB_PASS" "${DB_HOST:-127.0.0.1}" > "$CNF"
mysqldump --defaults-file="$CNF" --single-transaction --no-tablespaces --routines --triggers --default-character-set=utf8mb4 "$DB_NAME" | gzip -9 > "$DEST/db-$STAMP.sql.gz.part"
mv "$DEST/db-$STAMP.sql.gz.part" "$DEST/db-$STAMP.sql.gz"
tar -C "$SHARED" -czf "$DEST/files-$STAMP.tar.gz" storage
cp "$SHARED/.env" "$DEST/env-$STAMP"
find "$DEST" -maxdepth 1 -type f \( -name 'db-*' -o -name 'files-*' -o -name 'env-*' \) -mtime +"$KEEP_DAYS" -delete
echo "Backup $STAMP: $(du -sh "$DEST/db-$STAMP.sql.gz" | cut -f1) database, $(du -sh "$DEST/files-$STAMP.tar.gz" | cut -f1) files"
