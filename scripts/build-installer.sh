#!/usr/bin/env bash
# One folder to copy to the server: the installer, its service files, the backup script and a
# release. Build the release first (scripts/build-release.sh).
#
#   scripts/build-installer.sh [version]   ->  release/ortho-clinic-installer-<version>.tar.gz
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VERSION="${1:-$(node -p "require('./server/package.json').version")}"
REL="release/ortho-clinic-$VERSION.tar.gz"
[[ -f "$REL" && -f "$REL.sha256" ]] || { echo "Build the release first: scripts/build-release.sh --version $VERSION" >&2; exit 1; }
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
D="$STAGE/ortho-clinic-installer"
mkdir -p "$D"
cp -R deploy/install-clinic.sh deploy/ortho-clinic-backup.sh deploy/ortho-clinic-restore-drill.sh deploy/ortho-health-watch.sh deploy/ortho-clinic-update.sh deploy/ortho-clinic-git-update.sh deploy/ortho-clinic-bluegreen.sh deploy/systemd deploy/mirror "$D/"
# A first install has no libraries yet: a light package's full twin (release/full/, decisions/0222) goes in instead.
if [[ -f "release/full/$(basename "$REL")" ]]; then cp "release/full/$(basename "$REL")" "release/full/$(basename "$REL").sha256" "$D/"
else cp "$REL" "$REL.sha256" "$D/"; fi
# Signed releases carry their signature and the keys the server pins on first install.
# The signature covers the published package only, not a light package's full twin.
if [[ -f "$REL.sig" && ! -f "release/full/$(basename "$REL")" ]]; then cp "$REL.sig" deploy/release-keys.pem "$D/"; fi
cp docs/operations/install.md "$D/README.md"
chmod +x "$D"/*.sh
OUT="release/ortho-clinic-installer-$VERSION.tar.gz"
tar -C "$STAGE" -czf "$OUT" ortho-clinic-installer
(cd release && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" && cat "$(basename "$OUT").sha256")
