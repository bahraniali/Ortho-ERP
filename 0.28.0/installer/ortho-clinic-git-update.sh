#!/usr/bin/env bash
# Updates Ortho Clinic from the `releases` branch of its git repository (decisions/0040), for as
# long as GitHub Actions cannot build releases. Run by the operator as root through the updater;
# names and flags follow Ortho Core's ortho-core-update so the operator learns one pattern:
#
#   sudo ortho-clinic-update                 the newest release on the `releases` branch
#   sudo ortho-clinic-update 0.5.0           that version
#   sudo ortho-clinic-update --list          the versions on the branch and the one running
#   sudo ortho-clinic-update 0.5.0 --reinstall      the same or an older version again
#   sudo ortho-clinic-update 0.5.0 --installer      a newer one, through its own installer
#   sudo ortho-clinic-update --keys (--key)  the public halves of the deploy and signing keys
#   sudo bash ortho-clinic-git-update.sh 0.5.0 --domain clinic.ortho.ir --email you@example.com
#                                            first time, from a clone of the `releases` branch
#
# The release is built in the development team from a commit (scripts/publish-release.sh) and pushed
# to the orphan branch `releases`, one folder per version: the release tar.gz, its .sha256, the
# installer scripts, the notes and SHA256SUMS over all of them. This server never builds and never
# needs npm.
#
# What it does, in order:
#   1. fetches only that version's folder (shallow, sparse) over SSH with a READ-ONLY deploy key,
#      GitHub's host key pinned (ssh.github.com:443: some networks block port 22);
#   2. checks every file against SHA256SUMS, the release against its .sha256, and that the
#      version inside the release is the one asked for;
#   3. signs the release with this server's own Ed25519 key (/root/ortho-clinic-signing), whose
#      public half is pinned in /etc/ortho-clinic/release-keys.pem, because the updater and the
#      installer install signed releases only and that rule stays;
#   4. hands it over the EXISTING path (decisions/0030): the package, its signature and a
#      `request` into shared/update-request, then starts ortho-clinic-update.service, the root
#      updater that verifies again and runs the installer with its backup, switch, health check
#      and automatic rollback. With --installer or --reinstall, or on a server where the updater
#      or its install.env is not there yet, it runs the fetched version's install-clinic.sh
#      instead (the same steps, and it also refreshes the systemd units, scripts and the kept
#      installer copy), as it does while the kept copy predates library layers. A light package
#      whose base's libraries are not here (decisions/0222) brings its base in first, the same
#      way. A missing deploy key is made, its public half printed, and it stops.
#
# What this trusts (decided by the development team under the owner's go 2026-10-25; to review): the
# repository as GitHub serves it to the deploy key (host key pinned, read-only key) plus the
# checksums in the same commit. The signature made here proves only that THIS server's root took
# the release from git; it is not an offline signature by the release's author. Anyone who can
# push to the repository's releases branch can ship a release to this server.
#
# Never: build, run npm, run anything from the fetched folder but that version's install-clinic.sh,
# print a private key, or delete older versions anywhere.
#
# Paths can be changed through the environment only so that the tests can run it in a scratch
# folder (UPDATER_TEST=1 allows a non-root run).
set -euo pipefail
umask 077

REPO_URL="${REPO_URL:-https://github.com/bahraniali/Ortho-ERP.git}"
BRANCH="${BRANCH:-releases}"
BASE="${BASE:-/srv/ortho-clinic}"
REQUEST_DIR="${REQUEST_DIR:-$BASE/shared/update-request}"
STATUS_FILE="${STATUS_FILE:-$BASE/shared/update-status/result.json}"
WORK_ROOT="${WORK_ROOT:-/var/lib/ortho-clinic-update}"
KEYS="${KEYS:-/etc/ortho-clinic/release-keys.pem}"
INSTALL_ENV="${INSTALL_ENV:-/etc/ortho-clinic/install.env}"
DEPLOY_KEY="${DEPLOY_KEY:-/root/.ssh/ortho-clinic-releases}"
KNOWN_HOSTS="${KNOWN_HOSTS:-/etc/ortho-clinic/github_known_hosts}"
SIGNING_KEY="${SIGNING_KEY:-/root/ortho-clinic-signing/release-key.pem}"
BUNDLED_KEYS="${BUNDLED_KEYS:-$(cd "$(dirname "$0")" && pwd)/release-keys.pem}"
# How the root updater is started; the tests replace it with the updater script itself.
START_UPDATER="${START_UPDATER:-systemctl start ortho-clinic-update.service}"
# The installer copy the root updater runs (install-clinic.sh keeps it); without it, or without
# install.env, the fetched installer runs instead.
INSTALLER="${INSTALLER:-/usr/local/lib/ortho-clinic-installer/install-clinic.sh}"
VERSION_RE='^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$'

[[ $EUID -eq 0 || -n "${UPDATER_TEST:-}" ]] || { echo "Run with sudo." >&2; exit 1; }

die() { echo "!! $*" >&2; exit 1; }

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

usage() {
  sed -n '6,13p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

# --- keys -------------------------------------------------------------------------------------

# GitHub's published SSH host key (docs.github.com, "GitHub's SSH key fingerprints"), pinned so a
# man in the middle cannot serve another repository.
write_known_hosts() {
  install -d -m 0755 "$(dirname "$KNOWN_HOSTS")"
  cat > "$KNOWN_HOSTS" <<'HOSTS'
github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl
[ssh.github.com]:443 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl
HOSTS
  chmod 0644 "$KNOWN_HOSTS"
}

# Makes the read-only deploy key once; true when it was made now.
ensure_deploy_key() {
  [[ -f "$DEPLOY_KEY" ]] && return 1
  install -d -m 0700 "$(dirname "$DEPLOY_KEY")"
  ssh-keygen -q -t ed25519 -N '' -C "ortho-clinic-releases@$(hostname)" -f "$DEPLOY_KEY"
}

# Makes this server's signing key once and pins its public half; true when it was made now.
# Pinned next to the keys already there (the owner's key from GitHub releases stays trusted).
ensure_signing_key() {
  local made=1 pub
  if [[ ! -f "$SIGNING_KEY" ]]; then
    install -d -m 0700 "$(dirname "$SIGNING_KEY")"
    openssl genpkey -algorithm ed25519 -out "$SIGNING_KEY" 2>/dev/null
    chmod 0600 "$SIGNING_KEY"
    made=0
  fi
  pub="$(openssl pkey -in "$SIGNING_KEY" -pubout 2>/dev/null)"
  install -d -m 0755 "$(dirname "$KEYS")"
  # Nothing pinned yet: start from the keys this installer ships, as install-clinic.sh would on
  # its first signed install, so releases signed by the owner's key stay installable.
  if ! grep -q -- '-----BEGIN PUBLIC KEY-----' "$KEYS" 2>/dev/null && grep -q -- '-----BEGIN PUBLIC KEY-----' "$BUNDLED_KEYS" 2>/dev/null; then
    install -m 0644 "$BUNDLED_KEYS" "$KEYS"
  fi
  if ! grep -qxF "$(sed -n 2p <<<"$pub")" "$KEYS" 2>/dev/null; then
    { [[ -s "$KEYS" ]] && echo; echo "# This server's own key ($(hostname), made by ortho-clinic-update $(date -u +%F)): releases taken from git."; echo "$pub"; } >> "$KEYS"
    chmod 0644 "$KEYS"
  fi
  return $made
}

uses_ssh() { [[ "$REPO_URL" == ssh://* || "$REPO_URL" == git@* ]]; }
signing_public() { openssl pkey -in "$SIGNING_KEY" -pubout 2>/dev/null; }

# `--keys`: both keys, made when missing. Prints only public halves. `--quiet` (the installer's
# call) prints only what was made now.
cmd_keys() {
  local quiet="${1:-}" new_deploy=1 new_sign=1
  # The public edition reads a public repository over https (decisions/0376): no deploy key to make or show.
  if uses_ssh; then
    write_known_hosts
    ensure_deploy_key && new_deploy=0
  fi
  ensure_signing_key && new_sign=0
  if uses_ssh && [[ -z "$quiet" || $new_deploy -eq 0 ]]; then
    echo "Deploy key (add ONCE in GitHub: bahraniali/Ortho-Management-System > Settings > Deploy keys; leave «Allow write access» OFF):"
    cat "$DEPLOY_KEY.pub"
  fi
  if [[ -z "$quiet" || $new_sign -eq 0 ]]; then
    echo "This server's release key (pinned in $KEYS; send it to be added to deploy/release-keys.pem):"
    signing_public
  fi
}

# --- fetching ---------------------------------------------------------------------------------

# Git over SSH with the deploy key and GitHub's pinned host key; a missing deploy key is made,
# printed and the run stops, because GitHub must know it first.
git_remote() {
  if [[ "$REPO_URL" == ssh://* || "$REPO_URL" == git@* ]]; then
    if ensure_deploy_key; then
      echo "Made the deploy key. Add this public key ONCE in GitHub: bahraniali/Ortho-Management-System > Settings > Deploy keys > Add deploy key (leave «Allow write access» off), then run this again:"
      cat "$DEPLOY_KEY.pub"
      exit 1
    fi
    write_known_hosts
    GIT_SSH_COMMAND="ssh -i $DEPLOY_KEY -o IdentitiesOnly=yes -o UserKnownHostsFile=$KNOWN_HOSTS -o StrictHostKeyChecking=yes -o BatchMode=yes" \
      git -c protocol.version=2 "$@"
  else
    git -c protocol.version=2 "$@"
  fi
}

# Clones the newest commit of the releases branch without file contents (the folder list only).
clone_branch() {  # <dir>
  if ! git_remote clone -q --depth 1 --filter=blob:none --no-checkout --single-branch --branch "$BRANCH" "$REPO_URL" "$1" 2>"$1.err"; then
    echo "!! The $BRANCH branch could not be fetched:" >&2
    sed 's/^/   /' "$1.err" >&2
    die "Is the deploy key added in GitHub (read-only)? 'sudo ortho-clinic-update --keys' prints it."
  fi
}

versions_on_branch() { git -C "$1" ls-tree --name-only "$BRANCH" | grep -E "$VERSION_RE" | sort -V || true; }

# Checks out only the <version>/ folders of the clone (a light package's base beside it).
checkout_version() {  # <dir> <version>...
  local dir="$1" v folders=(); shift
  for v in "$@"; do folders+=("/$v/"); done
  git -C "$dir" sparse-checkout set --no-cone "${folders[@]}" >/dev/null
  git_remote -C "$dir" checkout -q "$BRANCH" 2>"$dir.err" || true
  for v in "$@"; do
    [[ -d "$dir/$v" ]] || die "Version $v is not on the $BRANCH branch. Available: $(versions_on_branch "$dir" | tr '\n' ' ')"
  done
}

newer() { [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" == "$1" ]]; }

running_version() { sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$BASE/current/server/package.json" 2>/dev/null | head -n1; }

# Every file of the folder is in SHA256SUMS and matches; nothing outside it is trusted.
check_folder() {  # <folder> <version>
  local d="$1" v="$2" pkg="ortho-clinic-$2.tar.gz" listed inside
  [[ -f "$d/SHA256SUMS" ]] || { echo "!! $v has no SHA256SUMS; refusing." >&2; exit 1; }
  (cd "$d" && sha256sum --quiet --strict -c SHA256SUMS) || { echo "!! $v does not match its SHA256SUMS; refusing." >&2; exit 1; }
  listed="$(sed -E 's/^[0-9a-f]{64} [ *]//' "$d/SHA256SUMS" | sort)"
  [[ "$(cd "$d" && find . -type f ! -name SHA256SUMS | sed 's|^\./||' | sort)" == "$listed" ]] \
    || { echo "!! $v holds files that SHA256SUMS does not list; refusing." >&2; exit 1; }
  [[ -f "$d/$pkg" && -f "$d/$pkg.sha256" ]] || { echo "!! $v has no $pkg; refusing." >&2; exit 1; }
  (cd "$d" && sha256sum --quiet --strict -c "$pkg.sha256") || { echo "!! $pkg does not match its .sha256; refusing." >&2; exit 1; }
  inside="$(tar -xzOf "$d/$pkg" "ortho-clinic-$v/server/package.json" 2>/dev/null | sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' | head -n1 || true)"
  [[ "$inside" == "$v" ]] || { echo "!! $pkg does not hold version $v; refusing." >&2; exit 1; }
}

sign_package() {  # <file>
  if ensure_signing_key; then
    echo "    Made this server's release key (pinned in $KEYS; send it to be added to deploy/release-keys.pem):"
    signing_public
  fi
  openssl pkeyutl -sign -inkey "$SIGNING_KEY" -rawin -in "$1" -out "$1.sig"
  signing_public > "$1.pub"
  openssl pkeyutl -verify -pubin -inkey "$1.pub" -rawin -in "$1" -sigfile "$1.sig" >/dev/null
  rm -f "$1.pub"
}

# --- installing -------------------------------------------------------------------------------

# One file into the request folder: a new file made there by mktemp (O_EXCL), filled, then renamed
# over the target. Why: the folder is writable by the app's group (the Core agent drops its
# requests there), so a name in it may already be a link the app planted; writing through it as
# root would overwrite whatever it points at (phase-6 review 2026-10-26). A rename replaces the
# link itself.
put_request_file() {  # <source file> <name in the request folder>
  local tmp
  tmp="$(mktemp "$REQUEST_DIR/.in.XXXXXX")"
  cat "$1" > "$tmp"
  chmod 0640 "$tmp"
  mv -f "$tmp" "$REQUEST_DIR/$2"
}

# The existing path (decisions/0030): files into the request folder, `request` last by rename,
# then the root updater, which checks everything again as if a stranger wrote it.
hand_to_updater() {  # <folder> <version>
  local d="$1" v="$2" pkg="ortho-clinic-$2.tar.gz" id
  [[ ! -e "$REQUEST_DIR/request" ]] || { echo "!! Another update is waiting for the updater; try again in a few minutes." >&2; exit 1; }
  # `local-` ids are this command's: the app's agent never reports them to Core as an order.
  id="local-$(date -u +%Y%m%d%H%M%S)"
  put_request_file "$d/$pkg" "$pkg"
  put_request_file "$d/$pkg.sig" "$pkg.sig"
  printf 'id=%s\nversion=%s\n' "$id" "$v" > "$WORK/request"
  put_request_file "$WORK/request" request
  echo "==> Handed $v to the root updater ($id); backup, switch and health check follow (minutes)."
  $START_UPDATER || true
  local status
  status="$(sed -n "s/.*\"id\":\"$id\",\"status\":\"\([a-z_]*\)\".*/\1/p" "$STATUS_FILE" 2>/dev/null || true)"
  case "$status" in
    installed) echo "Done: Ortho Clinic $v is running." ;;
    rolled_back) echo "!! $v did not start; the previous version runs again. See: sudo journalctl -u ortho-clinic-update -n 80" >&2; exit 1 ;;
    *) echo "!! The update did not finish ($(sed -n 's/.*"message":"\([^"]*\)".*/\1/p' "$STATUS_FILE" 2>/dev/null || echo 'no status')). See: sudo journalctl -u ortho-clinic-update -n 80" >&2; exit 1 ;;
  esac
}

# The fetched version's own installer, with the first install's settings unless given now.
run_installer() {  # <folder> <version> <domain> <email>
  local d="$1" v="$2" domain="$3" email="$4" hestia_user="" port=""
  if [[ -f "$INSTALL_ENV" ]]; then
    # Written by install-clinic.sh with printf %q: plain assignments, no commands.
    # shellcheck disable=SC1090
    . "$INSTALL_ENV"
    domain="${domain:-${DOMAIN:-}}"; email="${email:-${EMAIL:-}}"; hestia_user="${HESTIA_USER:-}"; port="${PORT:-}"
  fi
  [[ -n "$domain" && -n "$email" ]] || die "No earlier install found: give --domain clinic.ortho.ir --email you@example.com."
  [[ -f "$d/installer/install-clinic.sh" ]] || die "$v has no installer folder; refusing."
  echo "==> Running the installer of $v"
  HESTIA_USER="${HESTIA_USER:-$hestia_user}" PORT="${PORT:-${port:-3300}}" ${INSTALLER_SHELL:-bash} "$d/installer/install-clinic.sh" "$domain" "$email" "$d/ortho-clinic-$v.tar.gz"
}

# True when the root updater can take a request: its folders, the installer copy it runs and the
# first install's settings are all there (install-clinic.sh 0.5.0 or later made them).
updater_ready() { [[ -d "$REQUEST_DIR" && ! -L "$REQUEST_DIR" && -d "$(dirname "$STATUS_FILE")" && -f "$INSTALLER" && -f "$INSTALL_ENV" ]]; }

main() {
  local version="" list="" keys="" quiet="" reinstall="" with_installer="" domain="" email=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --list) list=yes; shift ;;
      # --key as in ortho-lab-update and ortho-ir-update (phase-6 review): same output.
      --keys|--key) keys=yes; shift ;;
      --quiet) quiet=yes; shift ;;
      --reinstall) reinstall=yes; shift ;;
      --installer) with_installer=yes; shift ;;
      --domain) domain="${2:-}"; shift 2 ;;
      --email) email="${2:-}"; shift 2 ;;
      -h|--help) usage ;;
      -*) echo "unknown option: $1" >&2; usage ;;
      *) version="$1"; shift ;;
    esac
  done
  [[ -z "$version" || "$version" == latest || "$version" =~ $VERSION_RE ]] || die "bad version: $version"
  if [[ -n "$keys" ]]; then cmd_keys "$quiet"; return 0; fi
  command -v git >/dev/null || die "git is needed: sudo apt-get install -y git"

  install -d -m 0700 "$WORK_ROOT"
  # One run at a time; not the root updater's own lock, which it takes while this run waits for it.
  exec 8>"$WORK_ROOT/git.lock"
  flock -n 8 || die "Another update is running."
  # Global, not local: the EXIT trap runs after main has returned.
  WORK="$(mktemp -d "$WORK_ROOT/git.XXXXXX")"
  trap 'rm -rf "$WORK"' EXIT
  local r="$WORK/r"
  echo "==> Fetching the $BRANCH branch"
  clone_branch "$r"
  local running; running="$(running_version || true)"
  if [[ -n "$list" ]]; then
    echo "Running: ${running:-none}"
    echo "On the branch:"; versions_on_branch "$r" | sed 's/^/  /'
    return 0
  fi
  [[ -z "$version" || "$version" == latest ]] && version="$(versions_on_branch "$r" | tail -n1)"
  [[ -n "$version" ]] || die "The $BRANCH branch has no release yet."
  if [[ -n "$running" ]] && ! newer "$version" "$running"; then
    [[ -n "$reinstall" ]] || { echo "Ortho Clinic $running is running; $version is not newer. Nothing to do (use --reinstall to install it anyway)."; return 0; }
    # Migrations only go forward: an older release meets a newer database. The installer's
    # health check puts the running one back if it does not start.
    [[ "$version" == "$running" ]] || echo "!! $version is older than the running $running; its code meets the newer database." >&2
  fi

  echo "==> Checking $version"
  checkout_version "$r" "$version"
  check_folder "$r/$version" "$version"
  # A light package (decisions/0222) reuses the libraries of its base: when they are not here, the
  # base goes in first, through its own installer, which also keeps an installer copy that knows layers.
  local base; base="$(missing_base "$r/$version/ortho-clinic-$version.tar.gz" "$version")"
  if [[ -n "$base" ]]; then
    [[ -z "$running" ]] || ! newer "$running" "$base" \
      || die "$version reuses the libraries of $base, which is older than the running $running and not on this server; install a full release instead."
    echo "==> $version reuses the libraries of $base, which are not on this server: $base first"
    checkout_version "$r" "$version" "$base"
    check_folder "$r/$base" "$base"
    install_checked "$r/$base" "$base" yes "$domain" "$email"
  fi
  install_checked "$r/$version" "$version" "$with_installer$reinstall" "$domain" "$email"
}

# Signs a checked folder's package and installs it. The root updater refuses the same or an older
# version and runs the installer copy it keeps, so those cases, a server without the updater and a
# kept copy from before library layers go through the fetched installer.
install_checked() {  # <folder> <version> <own installer: non-empty for yes> <domain> <email>
  echo "    Checksums match (SHA256SUMS, .sha256) and the package holds $2."
  sign_package "$1/ortho-clinic-$2.tar.gz"
  echo "    Signed with this server's key."
  if [[ -n "$3" ]] || ! updater_ready || ! grep -q '^# --- library layers' "$INSTALLER"; then
    run_installer "$1" "$2" "$4" "$5"
  else
    hand_to_updater "$1" "$2"
  fi
}

# The whole script is parsed before it runs: the installer replaces this file while it is running.
main "$@"
exit $?
