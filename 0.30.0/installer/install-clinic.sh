#!/usr/bin/env bash
# Installs or updates Ortho Clinic on the server Ortho Platform and Ortho Lab already use,
# fully separate from both:
#
#   sudo [HESTIA_USER=<user>] [SMS_API_KEY=... SMS_OTP_TEMPLATE=...] [ORTHO_CORE_URL=... ORTHO_CORE_CLIENT_ID=... ORTHO_CORE_CLIENT_SECRET=... CORE_SIGN_IN=on] [ORTHO_CORE_AGENT_KEY=...] bash install-clinic.sh <domain> <email> [ortho-clinic-X.Y.Z.tar.gz]
#
# Separate means: its own Linux user (orthoclinic), folder (/srv/ortho-clinic), Node.js 22
# (/opt/ortho-clinic-node), internal port (3300), database and user, systemd service and web
# domain. It never touches /srv/ortho, /srv/ortho-lab, their services, Node or databases.
#
# With HestiaCP the web domain, database and Let's Encrypt certificate go through Hestia as
# HESTIA_USER (default: the owner of PLATFORM_DOMAIN, app.ortho.ir, or the only non-admin user);
# without Hestia, plain Nginx, MariaDB and certbot are used.
#
# Re-running it with a newer release updates the app: the database and files are backed up first,
# the new release is switched in, and if it does not come up healthy the previous one is put back.
# .env (with APP_KEY), storage and backups are always kept.
#
# Releases from git (decisions/0040): `sudo ortho-clinic-update <version>` takes a release from the
# repository's releases branch and hands it to the same root updater; this script makes its keys.
#
# Updates from Ortho Core (decisions/0030): with ORTHO_CORE_AGENT_KEY in .env the app's agent
# reports to Core and downloads the releases the team orders there; this script installs the root
# updater (ortho-clinic-update.path) that runs this same script, kept in
# /usr/local/lib/ortho-clinic-installer, on each verified release, with the rollback below.
# SKIP_PACKAGES=yes (set by the updater) skips apt: the packages are there since the first install.
#
# SMS is optional: staff sign in with mobile and password. Without SMS_API_KEY and
# SMS_OTP_TEMPLATE, codes by SMS (and so the patient portal sign-in) stay off until they are set.
set -euo pipefail
# Normal permissions for what this installer makes (the app's Node, releases,
# web files), whoever calls it: the root update commands run it under their
# own `umask 077`, which left the Node folder root-only and the service unable
# to start ("node: Permission denied", Orthoapps 2026-12-15). Secrets below
# still get their own tighter umask or chmod.
umask 022

DOMAIN="${1:-}"
EMAIL="${2:-}"
RELEASE="${3:-}"
if [[ -z "$DOMAIN" || -z "$EMAIL" ]]; then
  echo "Usage: sudo [HESTIA_USER=<hestia user>] bash install-clinic.sh <domain> <email> [ortho-clinic-X.Y.Z.tar.gz]" >&2
  exit 1
fi
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
BASE=/srv/ortho-clinic
SHARED=$BASE/shared
NODE_DIR=/opt/ortho-clinic-node
NODE_VERSION=v22.22.0
NODE="$NODE_DIR/bin/node"
APP_USER=orthoclinic
SERVICE=ortho-clinic
PORT="${PORT:-3300}"
DB_NAME=orthoclinic
DB_USER=orthoclinic
CRED_FILE=/root/ortho-clinic-database.txt
HESTIA_USER="${HESTIA_USER:-}"
HBIN=/usr/local/hestia/bin
# Blue-green updates (decisions/0379): two slots (3301, 3302) behind an Nginx upstream, switched with no
# downtime and rolled back in seconds. On by default on plain Nginx (our own servers); with HestiaCP the
# proxy template is Hestia's, so the single service on PORT stays. The choice is kept in install.env.
if [[ -z "${BLUE_GREEN:-}" && -f /etc/ortho-clinic/install.env ]]; then BLUE_GREEN="$(sed -n 's/^BLUE_GREEN=//p' /etc/ortho-clinic/install.env)"; fi
if [[ -z "${BLUE_GREEN:-}" ]]; then if [[ -n "$HESTIA_USER" ]]; then BLUE_GREEN=no; else BLUE_GREEN=yes; fi; fi
[[ "$BLUE_GREEN" == yes && -n "$HESTIA_USER" ]] && { echo "Blue-green needs plain Nginx, not HestiaCP; run with BLUE_GREEN=no." >&2; exit 1; }

for f in "$HERE/ortho-clinic-update.sh" "$HERE/ortho-clinic-git-update.sh" "$HERE/systemd/ortho-clinic-update.path" "$HERE/systemd/ortho-clinic-update.service" "$HERE/systemd/ortho-clinic.service" "$HERE/systemd/ortho-clinic@.service" "$HERE/ortho-clinic-bluegreen.sh" "$HERE/systemd/ortho-clinic-backup.service" "$HERE/systemd/ortho-clinic-backup.timer" "$HERE/ortho-clinic-backup.sh" "$HERE/ortho-clinic-restore-drill.sh" "$HERE/ortho-health-watch.sh" "$HERE/systemd/ortho-health-watch.service" "$HERE/systemd/ortho-health-watch.timer"; do
  [[ -f "$f" ]] || { echo "Missing $f: run this script from the unpacked installer folder." >&2; exit 1; }
done
for p in 3000 3200; do
  [[ "$PORT" != "$p" ]] || { echo "Port $p belongs to Ortho Platform or Ortho Lab; choose another PORT." >&2; exit 1; }
done

# The release: the given file, or the only one next to this script.
if [[ -z "$RELEASE" ]]; then
  FOUND=()
  for t in "$HERE"/ortho-clinic-[0-9]*.tar.gz; do [[ -f "$t" ]] && FOUND+=("$t"); done
  [[ ${#FOUND[@]} -eq 1 ]] && RELEASE="${FOUND[0]}"
fi
[[ -n "$RELEASE" && -f "$RELEASE" ]] || { echo "Give the release (ortho-clinic-X.Y.Z.tar.gz) as the third argument." >&2; exit 1; }
RELEASE="$(cd "$(dirname "$RELEASE")" && pwd)/$(basename "$RELEASE")"
if [[ -f "$RELEASE.sha256" ]]; then
  (cd "$(dirname "$RELEASE")" && sha256sum -c "$(basename "$RELEASE").sha256" >/dev/null) || { echo "!! $RELEASE does not match its .sha256: the file is damaged or changed." >&2; exit 1; }
else
  echo "!! No $RELEASE.sha256 next to the release; it cannot be checked." >&2
  exit 1
fi

# --- Core's updates key (decisions/0041; the same block in ortho-clinic-update.sh and
# install-clinic.sh, checked by server/test/updaterScript.test.ts: each script runs on its own) ---
# Ortho Core signs the releases it takes from git or an owner uploads with one key of its own and
# its root side writes the public half to /etc/ortho-core/updates-key.pem (decided by the build
# thread under the owner's go 2026-10-26; to review). Whoever controls Core can therefore install
# here; that is the owner's ask (updates from Core). The file counts only when it is a plain file
# owned by root and writable by nobody else: otherwise anyone who could write it could add a key.
CORE_UPDATES_KEY_FILE="${CORE_UPDATES_KEY_FILE:-/etc/ortho-core/updates-key.pem}"
core_updates_key() {  # prints the file's public key blocks when it may be trusted, else nothing
  local f="$CORE_UPDATES_KEY_FILE" owner=0 mode d dmode
  [[ -e "$f" || -L "$f" ]] || return 0
  # Tests run unprivileged and name their own uid; a real run never sets UPDATER_TEST.
  [[ -n "${UPDATER_TEST:-}" ]] && owner="${CORE_KEY_OWNER_UID:-0}"
  mode="$(stat -c %a "$f" 2>/dev/null || echo 777)"
  if [[ -L "$f" || ! -f "$f" || "$(stat -c %u "$f" 2>/dev/null)" != "$owner" ]] || (( 8#$mode & 8#022 )); then
    echo "!! $f is not a plain file owned by root and writable only by root; Ortho Core's updates key is not trusted." >&2
    return 0
  fi
  # Its folder too: whoever may write the folder can swap the file by a rename (phase-7 review 2026-10-26).
  d="$(dirname "$f")"
  dmode="$(stat -c %a "$d" 2>/dev/null || echo 777)"
  if [[ -L "$d" || ! -d "$d" || "$(stat -c %u "$d" 2>/dev/null)" != "$owner" ]] || (( 8#$dmode & 8#022 )); then
    echo "!! The folder of $f is not root's alone; Ortho Core's updates key is not trusted." >&2
    return 0
  fi
  sed -n '/-----BEGIN PUBLIC KEY-----/,/-----END PUBLIC KEY-----/p' "$f"
}
# --- end of Core's updates key ---

# --- library layers (decisions/0222; the same block in ortho-clinic-update.sh,
# install-clinic.sh and ortho-clinic-git-update.sh, checked by server/test/updaterScript.test.ts: each script runs on its own) ---
# A release whose libraries did not change ships without server/node_modules («بستهٔ سبک»). Its
# server/deps.json names the libraries' hash and `base`, the release that brought them. The
# installer keeps each hash's libraries once, in $DEPS_DIR/<hash>/node_modules, and links every
# release to them, so a light package installs only where its base's libraries already are.
DEPS_DIR="${DEPS_DIR:-$BASE/deps}"
release_deps() {  # <package> <version>: prints "<hash> <base>" from server/deps.json; nothing for a release without one
  local json hash base
  json="$(tar -xzOf "$1" "ortho-clinic-$2/server/deps.json" 2>/dev/null | tr -d '[:space:]' || true)"
  hash="$(sed -n 's/.*"hash":"\([0-9a-f]\{64\}\)".*/\1/p' <<<"$json")"
  base="$(sed -n 's/.*"base":"\([0-9]\{1,\}\.[0-9]\{1,\}\.[0-9]\{1,\}\)".*/\1/p' <<<"$json")"
  if [[ -n "$hash" && -n "$base" ]]; then echo "$hash $base"; fi
}
ships_libraries() {  # <package> <version>: true when the package carries its own server/node_modules
  tar -tzf "$1" "ortho-clinic-$2/server/node_modules" >/dev/null 2>&1
}
missing_base() {  # <package> <version>: prints the base version when this light package's libraries are not here
  local deps
  deps="$(release_deps "$1" "$2")"
  [[ -n "$deps" ]] || return 0
  ships_libraries "$1" "$2" && return 0
  [[ -d "$DEPS_DIR/${deps%% *}/node_modules" ]] || echo "${deps#* }"
}
# --- end of library layers ---

# Library layers, the installer's side (decisions/0222). Owned like the releases: root writes, the app reads.
LAYER_OWNER="${LAYER_OWNER:-root:$APP_USER}"
link_layer() {  # <unpacked release> <hash>: moves its libraries into their layer (once per hash) and links them
  local release="$1" layer="$DEPS_DIR/$2"
  install -d -m 0750 "$DEPS_DIR" && chown "$LAYER_OWNER" "$DEPS_DIR"
  if [[ -d "$release/server/node_modules" && ! -L "$release/server/node_modules" ]]; then
    if [[ -d "$layer/node_modules" ]]; then
      rm -rf "$release/server/node_modules"
    else
      rm -rf "$layer" "$layer.tmp" && mkdir -p "$layer.tmp"
      mv "$release/server/node_modules" "$layer.tmp/"
      chown -R "$LAYER_OWNER" "$layer.tmp" && chmod -R u=rwX,g=rX,o= "$layer.tmp"
      mv -T "$layer.tmp" "$layer"
    fi
  fi
  [[ -d "$layer/node_modules" ]] || return 1
  ln -sfn "$layer/node_modules" "$release/server/node_modules"
}
drop_unused_layers() {  # removes the layers no kept release links to
  local layer release used
  for layer in "$DEPS_DIR"/*/; do
    [[ -d "$layer" ]] || continue
    used=""
    for release in "$BASE"/releases/*/; do
      if [[ "$(readlink "${release}server/node_modules" 2>/dev/null || true)" == "${layer%/}/node_modules" ]]; then used=yes; break; fi
    done
    [[ -n "$used" ]] || rm -rf "$layer"
  done
}
# --- end of library layers: install ---

# Signature: the first signed release pins its public keys in $PINNED_KEYS; from then on every
# release must carry a .sig from one of those keys or Ortho Core's updates key (a release Core
# delivered, handed over by the root updater), whatever keys a later bundle ships.
PINNED_KEYS=/etc/ortho-clinic/release-keys.pem
has_keys() { [[ -f "$1" ]] && grep -q -- '-----BEGIN PUBLIC KEY-----' "$1"; }
signed_by() {  # <keys file> <file>: true when one of the keys signed <file> (<file>.sig)
  local tmp k ok=1
  tmp="$(mktemp -d)"
  awk -v d="$tmp" '/-----BEGIN PUBLIC KEY-----/{n++} n{print > (d "/k" n ".pem")}' "$1"
  for k in "$tmp"/k*.pem; do
    [[ -f "$k" ]] || continue
    if openssl pkeyutl -verify -pubin -inkey "$k" -rawin -in "$2" -sigfile "$2.sig" >/dev/null 2>&1; then ok=0; break; fi
  done
  rm -rf "$tmp"
  return $ok
}
KEYS=""
if has_keys "$PINNED_KEYS"; then KEYS="$PINNED_KEYS"; elif has_keys "$HERE/release-keys.pem"; then KEYS="$HERE/release-keys.pem"; fi
TRUSTED="$(mktemp)"
{ [[ -z "$KEYS" ]] || cat "$KEYS"; core_updates_key; } > "$TRUSTED"
if has_keys "$TRUSTED"; then
  [[ -f "$RELEASE.sig" ]] || { rm -f "$TRUSTED"; echo "!! $RELEASE has no signature ($RELEASE.sig); this server only installs signed releases." >&2; exit 1; }
  signed_by "$TRUSTED" "$RELEASE" || { rm -f "$TRUSTED"; echo "!! The signature of $RELEASE does not match a trusted key (${KEYS:-none pinned} or $CORE_UPDATES_KEY_FILE)." >&2; exit 1; }
  echo "Signature checked (${KEYS:-no pinned keys} and Ortho Core's updates key when present)."
  # Only the app's own keys are pinned; Core's key stays in Core's file, so rotating it there is enough.
  if [[ -n "$KEYS" && "$KEYS" != "$PINNED_KEYS" ]]; then
    install -d -m 0755 "$(dirname "$PINNED_KEYS")"
    install -m 0644 "$KEYS" "$PINNED_KEYS"
    echo "Trusted release keys saved to $PINNED_KEYS."
  fi
else
  echo "!! $RELEASE is not signed (no trusted keys); only its checksum was checked." >&2
fi
rm -f "$TRUSTED"
VERSION="$(basename "$RELEASE" .tar.gz)"; VERSION="${VERSION#ortho-clinic-}"
NEED="$(missing_base "$RELEASE" "$VERSION")"
[[ -z "$NEED" ]] || { echo "!! $VERSION is a light package: it reuses the libraries of clinic $NEED, which are not on this server. Install $NEED first (sudo ortho-clinic-update $VERSION does both)." >&2; exit 1; }

# Hestia user: the owner of the platform's domain, else the only non-admin user.
if [[ -z "$HESTIA_USER" && -x "$HBIN/v-add-web-domain" ]]; then
  HESTIA_USER="$("$HBIN/v-search-domain-owner" "${PLATFORM_DOMAIN:-app.ortho.ir}" 2>/dev/null | head -n1 | tr -d '[:space:]' || true)"
  if [[ -z "$HESTIA_USER" ]]; then
    mapfile -t HUSERS < <("$HBIN/v-list-users" plain 2>/dev/null | cut -f1 | grep -vx admin || true)
    if [[ ${#HUSERS[@]} -eq 1 ]]; then HESTIA_USER="${HUSERS[0]}"; else
      echo "Hestia is installed but the Hestia user could not be chosen. Run again with HESTIA_USER=<one of: ${HUSERS[*]:-none}>." >&2
      exit 1
    fi
  fi
  echo "==> Hestia user: $HESTIA_USER"
fi
if [[ -n "$HESTIA_USER" ]]; then
  [[ -x "$HBIN/v-add-web-domain" ]] || { echo "HESTIA_USER is set but Hestia is not installed." >&2; exit 1; }
  "$HBIN/v-list-user" "$HESTIA_USER" >/dev/null 2>&1 || { echo "Hestia user '$HESTIA_USER' does not exist." >&2; exit 1; }
  DB_NAME="${HESTIA_USER}_clinic"
  DB_USER="${HESTIA_USER}_clinic"
fi

# The port must be free unless it is the clinic itself (an update). No pipe into `grep -q`: under pipefail
# its early exit can SIGPIPE `ss` and read a used port as free (decisions/0310).
if ! systemctl is-active --quiet $SERVICE 2>/dev/null && [[ -n "$(ss -Hltn "sport = :$PORT" 2>/dev/null)" ]]; then
  echo "Port $PORT is already used by another program; nothing was changed. Run again with PORT=<free port>." >&2
  exit 1
fi

if [[ "${SKIP_PACKAGES:-}" == yes ]]; then
  echo "==> Packages: skipped (an update from Ortho Core; they are there since the first install)"
else
  echo "==> Packages"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  if [[ -n "$HESTIA_USER" ]]; then
    apt-get install -y ca-certificates curl xz-utils
  else
    apt-get install -y ca-certificates curl xz-utils nginx mariadb-server mariadb-client certbot python3-certbot-nginx
  fi
fi

echo "==> Node.js $NODE_VERSION for the clinic only ($NODE_DIR)"
if [[ ! -x "$NODE" || "$("$NODE" -v 2>/dev/null)" != "$NODE_VERSION" ]]; then
  base="${NODE_MIRROR:-https://nodejs.org/dist}"
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) echo "Unsupported CPU $(uname -m)" >&2; exit 1 ;; esac
  name="node-$NODE_VERSION-linux-$arch.tar.xz"
  tmp="$(mktemp -d)"
  if ! curl -fsSL "$base/$NODE_VERSION/$name" -o "$tmp/$name" || ! curl -fsSL "$base/$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"; then
    echo "!! Node.js could not be downloaded. Run again with NODE_MIRROR=<a mirror of nodejs.org/dist>, e.g. https://npmmirror.com/mirrors/node" >&2
    exit 1
  fi
  (cd "$tmp" && grep " $name\$" SHASUMS256.txt | sha256sum -c -) || { echo "!! Node.js download failed its checksum." >&2; exit 1; }
  rm -rf "$NODE_DIR.new" && mkdir -p "$NODE_DIR.new"
  tar -xJf "$tmp/$name" -C "$NODE_DIR.new" --strip-components=1
  rm -rf "$NODE_DIR" && mv "$NODE_DIR.new" "$NODE_DIR"
  rm -rf "$tmp"
fi
"$NODE" -v

echo "==> User and folders"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --user-group --home-dir $BASE --no-create-home --shell /usr/sbin/nologin "$APP_USER"
install -d -o root -g "$APP_USER" -m 0750 $BASE $BASE/releases $SHARED
install -d -o "$APP_USER" -g "$APP_USER" -m 0770 $SHARED/storage
install -d -o root -g root -m 0700 $BASE/backups

echo "==> Database"
rand() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
if [[ ! -f "$CRED_FILE" ]]; then
  DB_PASS="$(rand 24)"
  if [[ -n "$HESTIA_USER" ]]; then
    if ! "$HBIN/v-list-database" "$HESTIA_USER" "$DB_NAME" >/dev/null 2>&1; then
      "$HBIN/v-add-database" "$HESTIA_USER" clinic clinic "$DB_PASS" mysql
    else
      "$HBIN/v-change-database-password" "$HESTIA_USER" "$DB_NAME" "$DB_PASS"
    fi
  else
    systemctl enable --now mariadb
    mysql -u root <<SQL
CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
CREATE USER IF NOT EXISTS '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASS';
GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'localhost';
GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
  fi
  (umask 077 && printf 'Ortho Clinic database\nhost: 127.0.0.1\nport: 3306\nname: %s\nuser: %s\npassword: %s\n' "$DB_NAME" "$DB_USER" "$DB_PASS" > "$CRED_FILE")
else
  DB_PASS="$(sed -n 's/^password: //p' "$CRED_FILE")"
fi

# The app connects over 127.0.0.1 with these credentials; prove it works before going on.
# Some servers answer only for user@'%', or an anonymous ''@localhost account shadows it:
# then give the clinic's own user explicit localhost and 127.0.0.1 accounts (as MySQL root).
db_login_ok() {
  local cnf; cnf="$(mktemp)"
  printf '[client]\nuser=%s\npassword=%s\nhost=127.0.0.1\n' "$DB_USER" "$DB_PASS" > "$cnf"
  mysql --defaults-file="$cnf" -e 'SELECT 1' "$DB_NAME" >/dev/null 2>&1; local ok=$?
  rm -f "$cnf"; return $ok
}
if ! db_login_ok; then
  echo "    Fixing database access for $DB_USER"
  mysql -u root <<SQL
CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
CREATE USER IF NOT EXISTS '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'127.0.0.1' IDENTIFIED BY '$DB_PASS';
GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'localhost';
GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
  if ! db_login_ok; then
    echo "!! $DB_USER still cannot sign in to $DB_NAME over 127.0.0.1. MySQL says:" >&2
    cnf="$(mktemp)"; printf '[client]\nuser=%s\npassword=%s\nhost=127.0.0.1\n' "$DB_USER" "$DB_PASS" > "$cnf"
    mysql --defaults-file="$cnf" -e 'SELECT 1' "$DB_NAME" 2>&1 >/dev/null | sed 's/^/   /' >&2 || true
    rm -f "$cnf"; exit 1
  fi
fi

echo "==> Settings ($SHARED/.env)"
FIRST_INSTALL=""
if [[ ! -f $SHARED/.env ]]; then
  FIRST_INSTALL=yes
  (umask 027 && cat > $SHARED/.env <<ENV
NODE_ENV=production
APP_URL=https://$DOMAIN
# Encrypts national codes, medical history and patient files. Back it up; never change it.
APP_KEY=$(head -c 32 /dev/urandom | base64)
INSTALL_KEY=$(rand 12)
HOST=127.0.0.1
PORT=$PORT
TRUST_PROXY=loopback
APP_TIMEZONE=Asia/Tehran
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=$DB_NAME
DB_USERNAME=$DB_USER
DB_PASSWORD=$DB_PASS
SMS_DRIVER=$( [[ -n "${SMS_API_KEY:-}" && -n "${SMS_OTP_TEMPLATE:-}" ]] && echo smsir || echo off )
SMS_API_KEY=${SMS_API_KEY:-}
SMS_OTP_TEMPLATE=${SMS_OTP_TEMPLATE:-}
# Ortho Core (decisions/0030, 0031). Empty id/secret = not connected; CORE_SIGN_IN=on checks staff
# passwords in Core (only after «اجازهٔ ورود کاربران» is on for this client there); it stays off by default
# and the team switches it from Core's settings later (decisions/0382).
# Empty agent key = the agent that reports to Core and takes its settings and updates is off.
ORTHO_CORE_URL=${ORTHO_CORE_URL:-https://core.ortho.ir}
ORTHO_CORE_CLIENT_ID=${ORTHO_CORE_CLIENT_ID:-}
ORTHO_CORE_CLIENT_SECRET=${ORTHO_CORE_CLIENT_SECRET:-}
CORE_SIGN_IN=${CORE_SIGN_IN:-off}
ORTHO_CORE_AGENT_KEY=${ORTHO_CORE_AGENT_KEY:-}
PAYMENT_DRIVER=zarinpal
ZARINPAL_SANDBOX=false
STORAGE_DIR=$SHARED/storage
RUN_WORKER=true
ENV
  )
else
  # Keep everything; only fill the SMS settings when given now and still empty.
  for k in SMS_API_KEY SMS_OTP_TEMPLATE; do
    v="${!k:-}"
    if [[ -n "$v" ]] && grep -q "^$k=$" $SHARED/.env; then sed -i "s|^$k=$|$k=$v|" $SHARED/.env; fi
  done
  # Ortho Core: given now → written (added to an older .env that lacks the line). An older .env
  # keeps its ORTHO_SSO_* lines; the app still reads them while the new names are empty.
  for k in ORTHO_CORE_URL ORTHO_CORE_CLIENT_ID ORTHO_CORE_CLIENT_SECRET CORE_SIGN_IN ORTHO_CORE_AGENT_KEY; do
    v="${!k:-}"
    [[ -z "$v" ]] && continue
    if grep -q "^$k=" $SHARED/.env; then sed -i "s|^$k=.*|$k=$v|" $SHARED/.env; else echo "$k=$v" >> $SHARED/.env; fi
  done
  # SMS was off and both settings are now there: turn codes on.
  if grep -q '^SMS_DRIVER=off$' $SHARED/.env && ! grep -qE '^SMS_API_KEY=$|^SMS_OTP_TEMPLATE=$' $SHARED/.env; then
    sed -i 's|^SMS_DRIVER=off$|SMS_DRIVER=smsir|' $SHARED/.env
  fi
fi
chown root:"$APP_USER" $SHARED/.env
chmod 0640 $SHARED/.env

echo "==> Backup tools"
install -m 0750 "$HERE/ortho-clinic-backup.sh" /usr/local/sbin/ortho-clinic-backup
# The app's command line as the app user, e.g. `sudo ortho-clinic-cli password 09121234567`.
cat > /usr/local/sbin/ortho-clinic-cli <<CLI
#!/usr/bin/env bash
cd $BASE/current/server && exec sudo -u $APP_USER env NODE_ENV=production ENV_FILE=$SHARED/.env $NODE dist/cli.js "\$@"
CLI
chmod 0750 /usr/local/sbin/ortho-clinic-cli
install -m 0644 "$HERE/systemd/ortho-clinic.service" "$HERE/systemd/ortho-clinic@.service" "$HERE/systemd/ortho-clinic-backup.service" "$HERE/systemd/ortho-clinic-backup.timer" /etc/systemd/system/

echo "==> Restore drill and health watch"
install -m 0750 "$HERE/ortho-clinic-restore-drill.sh" /usr/local/sbin/ortho-clinic-restore-drill
install -m 0750 "$HERE/ortho-health-watch.sh" /usr/local/sbin/ortho-health-watch
install -m 0644 "$HERE/systemd/ortho-health-watch.service" "$HERE/systemd/ortho-health-watch.timer" /etc/systemd/system/
# Kept on re-runs: the owner adds the Bale bot and the other apps' addresses here (decisions/0028).
if [[ ! -f /etc/ortho-health-watch.env ]]; then
  (umask 077 && cat > /etc/ortho-health-watch.env <<WATCHENV
# Bale alerts when an Ortho app goes down or comes back (docs/operations/install.md).
BALE_BOT_TOKEN=
BALE_CHAT_ID=
WATCH="clinic=https://$DOMAIN/health"
WATCHENV
  )
fi
echo "==> Updates from Ortho Core (root updater)"
# updates/: the agent's own (downloads in progress). update-request/: the agent drops a verified
# release here; its parent ($SHARED) is root's, so the app cannot swap the folder for a link.
# update-status/: the updater's answer, which the app reads but cannot change.
install -d -o "$APP_USER" -g "$APP_USER" -m 0700 $SHARED/updates
install -d -o root -g "$APP_USER" -m 0770 $SHARED/update-request
install -d -o root -g "$APP_USER" -m 0750 $SHARED/update-status
install -m 0750 "$HERE/ortho-clinic-update.sh" /usr/local/sbin/ortho-clinic-update
install -m 0750 "$HERE/ortho-clinic-bluegreen.sh" /usr/local/sbin/ortho-clinic-bluegreen
install -m 0644 "$HERE/systemd/ortho-clinic-update.path" "$HERE/systemd/ortho-clinic-update.service" /etc/systemd/system/
# The updater runs this installer again for each release, so it keeps a copy (root only).
INSTALLER_DIR=/usr/local/lib/ortho-clinic-installer
if [[ "$HERE" != "$INSTALLER_DIR" ]]; then
  rm -rf "$INSTALLER_DIR.new"
  install -d -m 0700 "$INSTALLER_DIR.new"
  cp -R "$HERE/install-clinic.sh" "$HERE/ortho-clinic-backup.sh" "$HERE/ortho-clinic-restore-drill.sh" "$HERE/ortho-health-watch.sh" "$HERE/ortho-clinic-update.sh" "$HERE/ortho-clinic-git-update.sh" "$HERE/ortho-clinic-bluegreen.sh" "$HERE/systemd" "$INSTALLER_DIR.new/"
  # The cloud mirrors of desktop clinics (decisions/0366): new-mirror.sh and its service template.
  if [[ -d "$HERE/mirror" ]]; then cp -R "$HERE/mirror" "$INSTALLER_DIR.new/"; fi
  rm -rf "$INSTALLER_DIR" && mv "$INSTALLER_DIR.new" "$INSTALLER_DIR"
fi
install -d -m 0755 /etc/ortho-clinic
(umask 077 && printf 'DOMAIN=%q\nEMAIL=%q\nHESTIA_USER=%q\nPORT=%q\nBLUE_GREEN=%q\n' "$DOMAIN" "$EMAIL" "$HESTIA_USER" "$PORT" "$BLUE_GREEN" > /etc/ortho-clinic/install.env)

# Releases from git (decisions/0040): the read-only deploy key and this server's signing key, made
# once; only their public halves are printed, and only when they were made now.
echo "==> Keys for releases from git"
bash "$HERE/ortho-clinic-git-update.sh" --keys --quiet || echo "!! The keys for releases from git could not be made; run: sudo ortho-clinic-update --keys" >&2

systemctl daemon-reload
systemctl enable --now ortho-clinic-backup.timer >/dev/null
systemctl enable --now ortho-health-watch.timer >/dev/null
systemctl enable --now ortho-clinic-update.path >/dev/null

echo "==> Release $VERSION"
TARGET="$BASE/releases/$VERSION-$(date +%Y%m%d%H%M%S)"
mkdir -p "$TARGET.tmp"
tar -xzf "$RELEASE" -C "$TARGET.tmp" --strip-components=1 --no-same-owner
[[ -f "$TARGET.tmp/server/dist/main.js" && -f "$TARGET.tmp/client/dist/.vite/manifest.json" ]] || { rm -rf "$TARGET.tmp"; echo "!! $RELEASE is not an Ortho Clinic release." >&2; exit 1; }
# The app can read its code but not change it.
chown -R root:"$APP_USER" "$TARGET.tmp"
chmod -R u=rwX,g=rX,o= "$TARGET.tmp"
read -r DEPS_HASH _ < <(release_deps "$RELEASE" "$VERSION") || true
if [[ -n "${DEPS_HASH:-}" ]]; then
  link_layer "$TARGET.tmp" "$DEPS_HASH" || { rm -rf "$TARGET.tmp"; echo "!! The libraries of $VERSION could not be put in place." >&2; exit 1; }
fi
mv "$TARGET.tmp" "$TARGET"
# Only a real earlier install counts (readlink -f also answers for a missing path).
PREVIOUS=""
if [[ -L $BASE/current && -d "$(readlink -f $BASE/current)" ]]; then PREVIOUS="$(readlink -f $BASE/current)"; fi

if [[ -n "$PREVIOUS" ]]; then
  echo "==> Backup before the update"
  /usr/local/sbin/ortho-clinic-backup "before-$VERSION"
fi

healthy() {
  for _ in $(seq 1 40); do
    curl -fsS -o /dev/null "http://127.0.0.1:$PORT/up" 2>/dev/null && return 0
    sleep 1
  done
  return 1
}

if [[ "$BLUE_GREEN" == yes ]]; then
  echo "==> Blue-green switch"
  bg=0
  /usr/local/sbin/ortho-clinic-bluegreen deploy "$TARGET" || bg=$?
  if [[ $bg -ne 0 ]]; then
    journalctl -u "ortho-clinic@*" -n 30 --no-pager >&2 || true
    # Nothing was switched: the release before keeps serving. Tell the root updater it was a rollback.
    if [[ -n "$PREVIOUS" && -n "${ROLLBACK_MARKER:-}" ]]; then touch "$ROLLBACK_MARKER"; fi
    echo "!! Version $VERSION did not start; $( [[ -n "$PREVIOUS" ]] && echo "the previous one keeps serving" || echo "nothing serves yet")." >&2
    exit 1
  fi
  # The single service of an install from before blue-green, now replaced by the slots.
  if systemctl is-enabled --quiet $SERVICE 2>/dev/null || systemctl is-active --quiet $SERVICE 2>/dev/null; then
    systemctl disable --now --quiet $SERVICE || true
  fi
fi

if [[ "$BLUE_GREEN" != yes ]]; then
echo "==> Starting"
ln -sfn "$TARGET" $BASE/current.new && mv -T $BASE/current.new $BASE/current
systemctl enable $SERVICE >/dev/null
systemctl restart $SERVICE
if ! healthy; then
  echo "!! Version $VERSION did not start. Last log lines:" >&2
  journalctl -u $SERVICE -n 30 --no-pager >&2 || true
  if [[ -n "$PREVIOUS" ]]; then
    echo "!! Putting back $(basename "$PREVIOUS"). The database backup from just before is in $BASE/backups." >&2
    # Tells the root updater (ortho-clinic-update.sh) this was a rollback, not a failure before the switch.
    if [[ -n "${ROLLBACK_MARKER:-}" ]]; then touch "$ROLLBACK_MARKER"; fi
    ln -sfn "$PREVIOUS" $BASE/current.new && mv -T $BASE/current.new $BASE/current
    systemctl restart $SERVICE
    healthy || echo "!! The previous version did not come up either; see journalctl -u $SERVICE" >&2
  fi
  exit 1
fi
fi

# Keep the running release and the two before it.
# A release a blue-green slot links to is kept too: it is what «برگشت» starts (decisions/0379).
mapfile -t OLD < <(ls -1dt $BASE/releases/*/ 2>/dev/null | tail -n +4)
KEEP=" $(readlink -f $BASE/current) $(readlink -f $BASE/slots/3301 2>/dev/null || true) $(readlink -f $BASE/slots/3302 2>/dev/null || true) "
for d in "${OLD[@]}"; do [[ "$KEEP" != *" $(readlink -f "$d") "* ]] && rm -rf "$d"; done
drop_unused_layers

# Blue-green: the upstream file ortho-clinic-bluegreen writes names the slot that serves (decisions/0379);
# Connection "" lets Nginx keep its connections to the slot open.
if [[ "$BLUE_GREEN" == yes ]]; then UPSTREAM_URL="http://ortho_clinic;
		proxy_set_header Connection \"\""; else UPSTREAM_URL="http://127.0.0.1:$PORT"; fi
PROXY_BLOCK="	client_max_body_size 16m;

	location ~ /\.(?!well-known\/) {
		deny all;
		return 404;
	}

	location / {
		proxy_pass $UPSTREAM_URL;
		proxy_http_version 1.1;
		proxy_set_header Host \$host;
		proxy_set_header X-Real-IP \$remote_addr;
		proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto \$scheme;
		proxy_read_timeout 120s;
	}"

if [[ -n "$HESTIA_USER" ]]; then
  echo "==> Hestia web domain, proxy template and SSL"
  WEB_USER="$("$HBIN/v-search-domain-owner" "$DOMAIN" web 2>/dev/null | head -n1 | tr -d '[:space:]' || true)"
  WEB_USER="${WEB_USER:-$HESTIA_USER}"
  "$HBIN/v-list-web-domain" "$WEB_USER" "$DOMAIN" >/dev/null 2>&1 || "$HBIN/v-add-web-domain" "$WEB_USER" "$DOMAIN"
  "$HBIN/v-delete-web-domain-alias" "$WEB_USER" "$DOMAIN" "www.$DOMAIN" >/dev/null 2>&1 || true
  # shellcheck disable=SC1091
  WEB_SYSTEM="$(. /usr/local/hestia/conf/hestia.conf; echo "${WEB_SYSTEM:-nginx}")"
  if [[ "$WEB_SYSTEM" == "nginx" ]]; then
    TPL_DIR=/usr/local/hestia/data/templates/web/nginx/php-fpm; P=web_port; PS=web_ssl_port
  else
    TPL_DIR=/usr/local/hestia/data/templates/web/nginx; P=proxy_port; PS=proxy_ssl_port
  fi
  cat > "$TPL_DIR/ortho-clinic-node.tpl" <<TPL
# Ortho Clinic: reverse proxy to the Node app on port $PORT (written by install-clinic.sh)
server {
	listen      %ip%:%$P%;
	server_name %domain_idn% %alias_idn%;
	access_log  /var/log/nginx/domains/%domain%.log combined;
	access_log  /var/log/nginx/domains/%domain%.bytes bytes;
	error_log   /var/log/nginx/domains/%domain%.error.log error;

	include %home%/%user%/conf/web/%domain%/nginx.forcessl.conf*;

$PROXY_BLOCK

	include %home%/%user%/conf/web/%domain%/nginx.conf_*;
}
TPL
  cat > "$TPL_DIR/ortho-clinic-node.stpl" <<TPL
# Ortho Clinic: reverse proxy to the Node app on port $PORT (written by install-clinic.sh)
server {
	listen      %ip%:%$PS% ssl;
	server_name %domain_idn% %alias_idn%;
	access_log  /var/log/nginx/domains/%domain%.log combined;
	access_log  /var/log/nginx/domains/%domain%.bytes bytes;
	error_log   /var/log/nginx/domains/%domain%.error.log error;

	ssl_certificate     %ssl_pem%;
	ssl_certificate_key %ssl_key%;

	include %home%/%user%/conf/web/%domain%/nginx.hsts.conf*;

$PROXY_BLOCK

	include %home%/%user%/conf/web/%domain%/nginx.ssl.conf_*;
}
TPL
  if [[ "$WEB_SYSTEM" == "nginx" ]]; then
    "$HBIN/v-change-web-domain-tpl" "$WEB_USER" "$DOMAIN" ortho-clinic-node yes
  else
    "$HBIN/v-change-web-domain-proxy-tpl" "$WEB_USER" "$DOMAIN" ortho-clinic-node "" yes
  fi
  # Ask Let's Encrypt only when the domain has no SSL yet. Read Hestia's own flag into a variable:
  # piping into `grep -q` under pipefail failed on every update (SIGPIPE), so each update asked for a
  # new certificate until Let's Encrypt answered 429 (Core 0.4.2 install, 2026-10-27).
  ssl_state="$("$HBIN/v-list-web-domain" "$WEB_USER" "$DOMAIN" json 2>/dev/null || true)"
  if [[ "$ssl_state" != *'"SSL": "yes"'* ]]; then
    if "$HBIN/v-add-letsencrypt-domain" "$WEB_USER" "$DOMAIN" ""; then
      "$HBIN/v-add-web-domain-ssl-force" "$WEB_USER" "$DOMAIN" >/dev/null 2>&1 || true
    else
      echo "!! SSL could not be issued yet. Point the DNS A record of $DOMAIN at this server, then in Hestia:"
      echo "   Web > $DOMAIN > Edit > SSL > Use Lets Encrypt (and automatic HTTPS redirection)."
    fi
  fi
else
  echo "==> Nginx and SSL"
  cat > /etc/nginx/sites-available/ortho-clinic <<NGINX
server {
	listen 80;
	server_name $DOMAIN;
$PROXY_BLOCK
}
NGINX
  ln -sf /etc/nginx/sites-available/ortho-clinic /etc/nginx/sites-enabled/ortho-clinic
  nginx -t
  systemctl reload nginx
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect \
    || echo "!! SSL could not be issued. Point the DNS A record of $DOMAIN here, then: sudo certbot --nginx -d $DOMAIN --redirect"
fi

echo
LIVE_PORT="$PORT"; [[ "$BLUE_GREEN" == yes ]] && LIVE_PORT="$(cat $BASE/active-port)"
echo "Done. Ortho Clinic $(curl -fsSI "http://127.0.0.1:$LIVE_PORT/up" | sed -n 's/^[Xx]-[Aa]pp-[Vv]ersion: //p' | tr -d '\r') is running on port $LIVE_PORT."
echo "Open:          https://$DOMAIN"
# Until the first clinic is created the app sends every visit to /install.
if [[ -n "$FIRST_INSTALL" ]] || curl -fsS -o /dev/null -w '%{redirect_url}' "http://127.0.0.1:$LIVE_PORT/" 2>/dev/null | grep -q '/install$'; then
  echo "Install key:   $(sed -n 's/^INSTALL_KEY=//p' $SHARED/.env)   (asked once by the web installer)"
fi
if grep -q '^SMS_DRIVER=off$' $SHARED/.env; then
  echo "SMS:           off. Staff sign in with mobile and password; the patient portal needs SMS."
  echo "               To turn it on later, re-run this script with SMS_API_KEY=... SMS_OTP_TEMPLATE=..."
fi
echo "Lost password: sudo ortho-clinic-cli password 09xxxxxxxxx"
echo "Backups:       $BASE/backups (nightly). Copy the env-* file (APP_KEY) somewhere off this server once."
echo "Logs:          sudo journalctl -u $SERVICE -f"
