#!/usr/bin/env bash
# The root updater: installs a clinic release that the Ortho Core agent downloaded and verified
# (decisions/0030), or that the operator took from git (`sudo ortho-clinic-update <version>`,
# ortho-clinic-git-update.sh, decisions/0040). Started by ortho-clinic-update.path when a
# `request` file appears; installed as /usr/local/sbin/ortho-clinic-update by install-clinic.sh.
# Never run by the web app.
#
# What it does, in order:
#   1. takes the request (copies it into a root-only folder, then removes it so the path unit
#      does not fire again), refusing links and anything but plain files;
#   2. verifies again, trusting nothing the web app says: the Ed25519 signature against the keys
#      pinned in /etc/ortho-clinic/release-keys.pem and Ortho Core's updates key
#      (/etc/ortho-core/updates-key.pem when root's alone, decisions/0041; no key at all = no
#      automatic update), and that the version inside the package is the one requested and newer
#      than the running one, and for a light package (decisions/0222) that its base's libraries are here;
#   3. runs the installer (install-clinic.sh, the copy kept in /usr/local/lib/ortho-clinic-installer)
#      on it, with the domain and e-mail of the first install: backup, switch, health check, and
#      automatic rollback when the new version does not start;
#   4. writes each step to the status file the agent reports to Core: installing, then installed,
#      rolled_back or failed. Messages are fixed sentences: no paths, secrets or log lines.
#
# Why a path unit and not sudo: the web app (user orthoclinic) gets no command it can run as
# root. It can only put files into update-request/, a folder whose parent belongs to root, and
# everything in it is checked again here as if a stranger had written it.
#
# The paths can be changed through the environment only so that the tests can run it in a
# scratch folder; systemd starts it with the defaults.
set -euo pipefail
umask 077

# systemd starts it with `--request` (ortho-clinic-update.service). Anything else is the
# operator's command for releases taken from git (`sudo ortho-clinic-update [version]`,
# decisions/0040), which hands them back to this same script through the request folder.
if [[ "${1:-}" != --request ]]; then exec bash "${GIT_UPDATE:-/usr/local/lib/ortho-clinic-installer/ortho-clinic-git-update.sh}" "$@"; fi

BASE="${BASE:-/srv/ortho-clinic}"
REQUEST_DIR="${REQUEST_DIR:-$BASE/shared/update-request}"
STATUS_FILE="${STATUS_FILE:-$BASE/shared/update-status/result.json}"
WORK_ROOT="${WORK_ROOT:-/var/lib/ortho-clinic-update}"
KEYS="${KEYS:-/etc/ortho-clinic/release-keys.pem}"
INSTALL_ENV="${INSTALL_ENV:-/etc/ortho-clinic/install.env}"
INSTALLER="${INSTALLER:-/usr/local/lib/ortho-clinic-installer/install-clinic.sh}"
APP_GROUP="${APP_GROUP:-orthoclinic}"
BLUEGREEN="${BLUEGREEN:-/usr/local/sbin/ortho-clinic-bluegreen}"

[[ $EUID -eq 0 || -n "${UPDATER_TEST:-}" ]] || { echo "Run as root (systemd does)." >&2; exit 1; }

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
install -d -m 0700 "$WORK_ROOT"

# One update at a time; a second trigger while one runs waits for the next request.
exec 9>"$WORK_ROOT/lock"
flock -n 9 || { echo "Another update is running."; exit 0; }

REQ="$REQUEST_DIR/request"
[[ -e "$REQ" || -L "$REQ" ]] || exit 0
[[ -d "$REQUEST_DIR" && ! -L "$REQUEST_DIR" ]] || { echo "!! $REQUEST_DIR is not a plain folder; refusing." >&2; rm -f "$REQ"; exit 1; }

WORK="$(mktemp -d "$WORK_ROOT/run.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

# Copies one file from the request folder without following links; true when it was a plain file.
take() {
  local from="$REQUEST_DIR/$1" to="$WORK/$1"
  [[ -e "$from" || -L "$from" ]] || return 1
  # Only a plain file is read: a FIFO or device placed by the app user would make cp block and
  # hold the update lock (security audit 2026-11-09).
  if [[ -L "$from" || ! -f "$from" ]]; then rm -f "$from"; return 1; fi
  cp --no-dereference --preserve=mode "$from" "$to" 2>/dev/null || { rm -f "$from"; return 1; }
  rm -f "$from"
  [[ -f "$to" && ! -L "$to" ]]
}

ID=""
VERSION=""
# Writes the status the agent reports. Written next to the target and renamed, so the agent never
# reads half a file; the folder belongs to root, the file is readable by the app's group.
status() {  # <installing|installed|rolled_back|failed> <message> [version]
  [[ -n "$ID" ]] || return 0
  local tmp
  tmp="$(mktemp "$(dirname "$STATUS_FILE")/.result.XXXXXX")"
  printf '{"id":"%s","status":"%s","version":"%s","message":"%s","at":"%s"}\n' "$ID" "$1" "${3:-}" "$2" "$(date -u +%FT%TZ)" > "$tmp"
  chgrp "$APP_GROUP" "$tmp" 2>/dev/null || true
  chmod 0640 "$tmp"
  mv -f "$tmp" "$STATUS_FILE"
  echo "update $ID: $1 ($2)"
}
fail() { status failed "$1"; echo "!! $1" >&2; exit 1; }

take request || { echo "!! The request is not a plain file; refusing." >&2; exit 1; }
ID="$(sed -n 's/^id=//p' "$WORK/request" | head -n1)"
VERSION="$(sed -n 's/^version=//p' "$WORK/request" | head -n1)"
[[ "$ID" =~ ^[A-Za-z0-9_-]{1,40}$ ]] || { ID=""; echo "!! The request has no usable id; refusing." >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$ ]] || fail "bad_version: the requested version is not a release version"

# A package.json's version (the running release's, a slot's, or the one inside a package).
version_of() { sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' | head -n1; }

# «برگشت به نسخهٔ قبل» from Core (decisions/0379): no package; the previous blue-green slot must hold
# exactly the version Core names, and switching back to it is the whole install. The database is not
# touched: migrations only add (decisions/0378), so the previous release runs on today's schema.
if [[ "$(sed -n 's/^action=//p' "$WORK/request" | head -n1)" == rollback ]]; then
  status installing "rolling back" "$VERSION"
  BG_MODE="$(sed -n 's/^BLUE_GREEN=//p' "$INSTALL_ENV" 2>/dev/null || true)"
  [[ "$BG_MODE" == yes ]] || fail "no_blue_green: this server has no previous slot to go back to"
  read -r _ _ PREV_RELEASE < <(bash "$BLUEGREEN" status)
  PREV_VERSION="$(version_of < "$BASE/releases/$PREV_RELEASE/server/package.json" 2>/dev/null || true)"
  [[ -n "$PREV_RELEASE" && "$PREV_RELEASE" != - && "$PREV_VERSION" == "$VERSION" ]] || fail "not_previous: $VERSION is not the release before this one on this server"
  bash "$BLUEGREEN" rollback || fail "rollback_failed: the previous release did not answer; nothing changed (journalctl -u ortho-clinic-update)"
  status installed "rolled back by request" "$VERSION"
  exit 0
fi

PKG="ortho-clinic-$VERSION.tar.gz"
status installing "verifying" "$VERSION"
take "$PKG" || fail "missing_package: the package is not a plain file in the request folder"
take "$PKG.sig" || fail "unsigned: the package has no signature file"

# Signature: the pinned keys (the installer pinned them on the first signed install) and Core's
# updates key count, nothing the request brings. Which one signed matters below.
{ cat "$KEYS" 2>/dev/null || true; } > "$WORK/pinned.pem"
core_updates_key > "$WORK/core.pem"
# grep reads the files itself: `cat … | grep -q` under pipefail failed whenever grep matched and left
# before cat finished writing (SIGPIPE), refusing a trusted release at random (found 2026-11-10, decisions/0310).
grep -q -- '-----BEGIN PUBLIC KEY-----' "$WORK/pinned.pem" "$WORK/core.pem" || fail "no_trusted_key: no release key is pinned on this server and Ortho Core's updates key is not there"
signed_by_one_of() {  # <keys file> <tag>: true when one of its keys signed the package
  local k
  awk -v d="$WORK" -v t="$2" '/-----BEGIN PUBLIC KEY-----/{n++} n{print > (d "/" t n ".pem")}' "$1"
  for k in "$WORK/$2"*.pem; do
    [[ -f "$k" ]] || continue
    openssl pkeyutl -verify -pubin -inkey "$k" -rawin -in "$WORK/$PKG" -sigfile "$WORK/$PKG.sig" >/dev/null 2>&1 && return 0
  done
  return 1
}
signed=""
if signed_by_one_of "$WORK/pinned.pem" pinkey; then signed=pinned
elif signed_by_one_of "$WORK/core.pem" corekey; then signed=core; fi
[[ -n "$signed" ]] || fail "bad_signature: the signature does not match a pinned release key or Ortho Core's updates key"

# Ortho Core's one key signs every app's packages and a detached signature covers bytes only, so
# a package only Core signed must say inside that it is the clinic's, of the version asked
# (phase-7 review 2026-10-26: no other app's Core-signed package installs here).
if [[ "$signed" == core ]]; then
  REQ="$(tar -xzOf "$WORK/$PKG" "ortho-clinic-$VERSION/release-requires.json" 2>/dev/null | tr -d '[:space:]' || true)"
  [[ "$REQ" == *'"app":"clinic"'* && "$REQ" == *"\"version\":\"$VERSION\""* ]] \
    || fail "not_clinic: the package's release-requires.json does not name the clinic $VERSION"
fi

# The version inside the signed package, not the one in the request, decides.
INSIDE="$(tar -xzOf "$WORK/$PKG" "ortho-clinic-$VERSION/server/package.json" 2>/dev/null | version_of || true)"
[[ "$INSIDE" == "$VERSION" ]] || fail "version_mismatch: the package does not hold version $VERSION"
RUNNING="$(version_of < "$BASE/current/server/package.json" 2>/dev/null || true)"
[[ "$RUNNING" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$ ]] || RUNNING=""
if [[ -n "$RUNNING" ]]; then
  [[ "$RUNNING" != "$VERSION" ]] || fail "same_version: $VERSION is already installed"
  [[ "$(printf '%s\n%s\n' "$RUNNING" "$VERSION" | sort -V | tail -n1)" == "$VERSION" ]] || fail "downgrade: $VERSION is older than the running $RUNNING"
fi
# A light package (decisions/0222) installs only where its base's libraries are; Core asks for the
# base first, and this says so again for an order that came anyway (or a server that lost them).
NEED="$(missing_base "$WORK/$PKG" "$VERSION")"
[[ -z "$NEED" ]] || fail "needs_base: install clinic $NEED first; $VERSION reuses its libraries"
(cd "$WORK" && sha256sum "$PKG" > "$PKG.sha256")

# DOMAIN, EMAIL, HESTIA_USER and PORT of the first install (written by install-clinic.sh, root only).
[[ -f "$INSTALL_ENV" ]] || fail "no_install_env: run install-clinic.sh once by hand with this version of the installer"
# shellcheck disable=SC1090
. "$INSTALL_ENV"
[[ -n "${DOMAIN:-}" && -n "${EMAIL:-}" && -f "$INSTALLER" ]] || fail "no_installer: run install-clinic.sh once by hand with this version of the installer"

status installing "installing" "$VERSION"
rc=0
ROLLBACK_MARKER="$WORK/rolled-back" SKIP_PACKAGES=yes HESTIA_USER="${HESTIA_USER:-}" PORT="${PORT:-3300}" \
  bash "$INSTALLER" "$DOMAIN" "$EMAIL" "$WORK/$PKG" || rc=$?

NOW="$(version_of < "$BASE/current/server/package.json" 2>/dev/null || true)"
if [[ "$NOW" == "$VERSION" ]]; then
  if [[ $rc -eq 0 ]]; then status installed "installed" "$VERSION"
  else status installed "installed; a later step of the installer failed (journalctl -u ortho-clinic-update)" "$VERSION"; fi
elif [[ -f "$WORK/rolled-back" ]]; then
  status rolled_back "the new version did not start; the previous one runs again (journalctl -u ortho-clinic-update)" "$RUNNING"
  exit 1
else
  fail "install_failed: the installer stopped before switching versions (journalctl -u ortho-clinic-update)"
fi
