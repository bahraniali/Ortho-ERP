#!/usr/bin/env bash
# Builds a release of Ortho Clinic for the server installer.
#
#   scripts/build-release.sh [--version 0.2.0] [--previous-deps <deps.json of the last published version>]
#
# Writes release/ortho-clinic-<version>.tar.gz (built server and client with production
# dependencies) and its .sha256, and release/release-requires.json: the apps and versions this
# release needs running (decisions/0041), from the root release-requires.json with this version,
# also inside the package at ortho-clinic-<version>/release-requires.json, where Ortho Core reads it. The installer (deploy/install-clinic.sh) checks the checksum,
# unpacks it under /srv/ortho-clinic/releases and switches to it after a database backup.
#
# Libraries («بستهٔ سبک», decisions/0222): server/deps.json in the package and release/deps.json
# name the libraries' hash (scripts/deps-layer.mjs) and `base`, the release that brought them. When
# --previous-deps names the same hash, the libraries did not change: the package ships without
# server/node_modules, `base` is the previous one's, and release-requires.json also requires
# "clinic": base, so Core and the server install the base first. The full package (with libraries)
# is then kept at release/full/ for the smoke start and the first-install bundle; it is never published.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION=""
PREVIOUS_DEPS=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --version) VERSION="$2"; shift 2 ;;
        --previous-deps) PREVIOUS_DEPS="$2"; shift 2 ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
    esac
done
VERSION="${VERSION:-$(node -p "require('./server/package.json').version")}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$ ]] || { echo "bad version: $VERSION" >&2; exit 2; }
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
OUT_DIR="$ROOT/release"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
# Checked before the build so a bad requirement stops it at once.
node scripts/release-requires.mjs release-requires.json "$VERSION" "$STAGE/release-requires.json"

echo "==> building $VERSION ($COMMIT)"
npm run build

echo "==> assembling"
P="$STAGE/ortho-clinic-$VERSION"
mkdir -p "$P/server" "$P/client"
cp -R server/dist server/migrations "$P/server/"
rm -f "$P"/server/dist/*.map
node -e '
  const p = require("./server/package.json");
  delete p.devDependencies; p.scripts = { start: "node dist/main.js" }; p.version = process.argv[2];
  require("fs").writeFileSync(process.argv[1], JSON.stringify(p, null, 2) + "\n");
' "$P/server/package.json" "$VERSION"
cp -R client/dist "$P/client/"
# Installed without the lockfile, so a library's new release can reach a package untested: server/package.json
# `overrides` pins the ones that broke a build (wasm-feature-detect 1.10.0, published 2026-11-09, uses syntax Node
# 22 cannot read and stopped tesseract's OCR; decisions/0285). check-ocr.mjs below is the guard that catches it.
(cd "$P/server" && npm install --omit=dev --no-audit --no-fund --ignore-scripts --no-package-lock --loglevel=error)
find "$P/server/node_modules" -type f \( -name '*.md' -o -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete
# Files no server ever loads (owner's report 2026-11-02: each clinic package was 35 MB since OCR came in 0.6.0):
# - tesseract.js-core's *.wasm.js are the browser builds with the wasm inlined as base64 (about 24 MB);
#   Node's getCore loads the *.js loaders with their *.wasm files, which stay (all six variants, since
#   it picks by CPU support and tesseract.js passes a boolean where it compares an engine mode);
# - sharp's wasm32 build is the fallback for platforms without a native binary; the server is linux-x64.
# scripts/check-ocr.mjs then runs a real Persian OCR in the package, so a pruned file it needs stops the build.
rm -f "$P"/server/node_modules/tesseract.js-core/*.wasm.js
rm -rf "$P/server/node_modules/@img/sharp-wasm32"
(cd "$P/server" && node "$ROOT/scripts/check-ocr.mjs")
printf '{"version":"%s","commit":"%s","built_at":"%s"}\n' "$VERSION" "$COMMIT" "$(date -u +%FT%TZ)" > "$P/RELEASE.json"

HASH="$(node "$ROOT/scripts/deps-layer.mjs" "$P/server/node_modules")"
DEPS_BASE="$VERSION"
if [[ -n "$PREVIOUS_DEPS" ]]; then
    read -r PREV_HASH PREV_BASE < <(node -e '
      const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      console.log(d.format === 1 ? `${d.hash} ${d.base}` : "- -");
    ' "$PREVIOUS_DEPS")
    if [[ "$PREV_HASH" == "$HASH" && "$PREV_BASE" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then DEPS_BASE="$PREV_BASE"; fi
fi
printf '{"format":1,"hash":"%s","base":"%s"}\n' "$HASH" "$DEPS_BASE" > "$P/server/deps.json"
mkdir -p "$OUT_DIR"
rm -rf "$OUT_DIR/full"
TAR="$OUT_DIR/ortho-clinic-$VERSION.tar.gz"
if [[ "$DEPS_BASE" != "$VERSION" ]]; then
    echo "==> libraries unchanged since $DEPS_BASE: a light package"
    node scripts/release-requires.mjs release-requires.json "$VERSION" "$STAGE/release-requires.json" "$DEPS_BASE"
    cp "$STAGE/release-requires.json" "$P/release-requires.json"
    mkdir -p "$OUT_DIR/full"
    tar -C "$STAGE" -czf "$OUT_DIR/full/$(basename "$TAR")" "ortho-clinic-$VERSION"
    (cd "$OUT_DIR/full" && sha256sum "$(basename "$TAR")" > "$(basename "$TAR").sha256")
    rm -rf "$P/server/node_modules"
else
    cp "$STAGE/release-requires.json" "$P/release-requires.json"
fi
tar -C "$STAGE" -czf "$TAR" "ortho-clinic-$VERSION"
(cd "$OUT_DIR" && sha256sum "$(basename "$TAR")" > "$(basename "$TAR").sha256")
cp "$STAGE/release-requires.json" "$OUT_DIR/release-requires.json"
cp "$P/server/deps.json" "$OUT_DIR/deps.json"
cat "$TAR.sha256"
echo "Installer bundle: scripts/build-installer.sh $VERSION"
