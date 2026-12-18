#!/usr/bin/env bash
# Builds the Windows desktop edition of Ortho Clinic on Linux (decisions/0370, docs/desktop/contract.md 13.5).
#
#   scripts/build-windows.sh [--version 0.11.2] [--cache <dir>] [--skip-build]
#
# Writes into release/windows/:
#   OrthoClinicSetup-<version>.exe       the installer (deploy/windows/installer.nsi, makensis)
#   ortho-clinic-win-<version>.zip       the update package for windows-runtime's update.ps1 (root: app\ and
#                                        release-requires.json, contract 13.3); Ortho Core signs it, not this script
#   SHA256SUMS
#
# Downloads, each pinned by version and SHA-256 below and kept in --cache (default ~/.cache/ortho-clinic-windows):
# Node 22 win-x64 (nodejs.org), MariaDB 11.4 LTS winx64 (archive.mariadb.org), WinSW 2 (api.nuget.org). A file
# whose checksum differs stops the build: a changed upstream file is never bundled silently. To move to a newer
# version, change the version and its SHA-256 together (the checksums are published beside each download;
# WinSW's was taken from the nuget package once, 2026-11-07).
#
# The app is built as for Linux (npm run build) and gets production libraries for win32-x64 (sharp's native
# @img/sharp-win32-x64); nothing in the bundle is built for Linux. --skip-build reuses client/dist and server/dist.
# Never signs, publishes or pushes anything.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

NODE_VERSION=22.23.4
NODE_SHA256=cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20
MARIADB_VERSION=11.4.13
MARIADB_SHA256=d62986d433eeebfde218560b276103831604a61e929e87f1a17f5aebd80257e2
WINSW_VERSION=2.11.0
WINSW_SHA256=b73c6c10ee634a782cb74024a4d802a6214647e44c432a2cc34b360c64f84766

VERSION=""
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/ortho-clinic-windows"
SKIP_BUILD=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --version) VERSION="$2"; shift 2 ;;
        --cache) CACHE="$2"; shift 2 ;;
        --skip-build) SKIP_BUILD=yes; shift ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
    esac
done
VERSION="${VERSION:-$(node -p "require('./server/package.json').version")}"
[[ "$VERSION" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)([.-][A-Za-z0-9.]+)?$ ]] || { echo "bad version: $VERSION" >&2; exit 2; }
# Windows' file version is four numbers; a pre-release suffix is left out of it (it stays in the name).
VIVERSION="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.${BASH_REMATCH[3]}.0"
command -v makensis >/dev/null || { echo "makensis (NSIS 3) is required" >&2; exit 2; }
command -v unzip >/dev/null || { echo "unzip is required" >&2; exit 2; }
command -v zip >/dev/null || { echo "zip is required" >&2; exit 2; }

OUT="$ROOT/release/windows"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$CACHE" "$OUT"

# fetch <url> <file name> <sha256>: downloads into the cache once, then checks the checksum every build.
fetch() {
    local url="$1" file="$CACHE/$2" sum="$3"
    if [[ ! -f "$file" ]]; then
        echo "==> downloading $2"
        curl -fsSL --retry 3 -o "$file.part" "$url"
        mv "$file.part" "$file"
    fi
    echo "$sum  $file" | sha256sum -c --quiet - || { echo "checksum mismatch: $file (deleted; run again to download it anew)" >&2; rm -f "$file"; exit 1; }
}

fetch "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-win-x64.zip" "node-v$NODE_VERSION-win-x64.zip" "$NODE_SHA256"
fetch "https://archive.mariadb.org/mariadb-$MARIADB_VERSION/winx64-packages/mariadb-$MARIADB_VERSION-winx64.zip" "mariadb-$MARIADB_VERSION-winx64.zip" "$MARIADB_SHA256"
fetch "https://api.nuget.org/v3-flatcontainer/winsw/$WINSW_VERSION/winsw.$WINSW_VERSION.nupkg" "winsw.$WINSW_VERSION.nupkg" "$WINSW_SHA256"
node scripts/release-requires.mjs release-requires.json "$VERSION" "$STAGE/release-requires.json"

if [[ -z "$SKIP_BUILD" ]]; then
    echo "==> building the app $VERSION"
    npm run build
fi
[[ -f server/dist/main.js && -f server/dist/cli.js && -d client/dist/assets ]] || { echo "no build in server/dist and client/dist" >&2; exit 1; }

S="$STAGE/server"      # what only the clinic server PC gets
C="$STAGE/common"      # what every PC gets
mkdir -p "$S/app/server" "$S/app/client" "$S/node" "$S/mariadb" "$S/winsw" "$C/scripts"

echo "==> app (production libraries for win32-x64)"
cp -R server/dist server/migrations "$S/app/server/"
rm -f "$S"/app/server/dist/*.map
node -e '
  const p = require("./server/package.json");
  delete p.devDependencies; p.scripts = { start: "node dist/main.js" }; p.version = process.argv[2];
  require("fs").writeFileSync(process.argv[1], JSON.stringify(p, null, 2) + "\n");
' "$S/app/server/package.json" "$VERSION"
cp -R client/dist "$S/app/client/"
# The lockfile's versions with win32-x64's optional native packages (security review 2026-12-18).
scripts/locked-server-deps.sh "$S/app/server/node_modules" --os=win32 --cpu=x64
find "$S/app/server/node_modules" -type f \( -name '*.md' -o -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete
# As build-release.sh (decisions/0221): the browser builds of tesseract.js-core and sharp's wasm fallback are
# never loaded by Node on a platform with a native sharp.
rm -f "$S"/app/server/node_modules/tesseract.js-core/*.wasm.js
rm -rf "$S/app/server/node_modules/@img/sharp-wasm32"
# check-ocr.mjs cannot run a Windows sharp here, so check what it would load is present and nothing is Linux's.
ls "$S"/app/server/node_modules/@img/sharp-win32-x64/lib/sharp-win32-x64-*.node >/dev/null || { echo "no @img/sharp-win32-x64 in the bundle" >&2; exit 1; }
ls "$S"/app/server/node_modules/tesseract.js-core/*.wasm >/dev/null || { echo "tesseract.js-core lost its wasm files" >&2; exit 1; }
if find "$S/app/server/node_modules" \( -name '*linux*' -o -name '*darwin*' \) -name '*.node' | grep -q .; then
    echo "a Linux or macOS native module is in the Windows bundle" >&2; exit 1
fi
printf '{"version":"%s","commit":"%s","built_at":"%s","platform":"win32-x64"}\n' "$VERSION" "$(git rev-parse --short HEAD 2>/dev/null || echo unknown)" "$(date -u +%FT%TZ)" > "$S/app/RELEASE.json"

echo "==> Node $NODE_VERSION"
unzip -q "$CACHE/node-v$NODE_VERSION-win-x64.zip" "node-v$NODE_VERSION-win-x64/node.exe" "node-v$NODE_VERSION-win-x64/LICENSE" -d "$STAGE/unz"
mv "$STAGE/unz/node-v$NODE_VERSION-win-x64/"* "$S/node/"

echo "==> MariaDB $MARIADB_VERSION"
unzip -q "$CACHE/mariadb-$MARIADB_VERSION-winx64.zip" -d "$STAGE/unz"
M="$STAGE/unz/mariadb-$MARIADB_VERSION-winx64"
# Debug symbols, headers, link libraries, Java connectors, RocksDB and the duplicate backup binary: a clinic
# server runs mysqld and the client tools only (about 450 MB less before compression).
find "$M" -type f \( -name '*.pdb' -o -name '*.lib' -o -name '*.jar' -o -name '*.pl' \) -delete
rm -rf "$M/include" "$M/bin/mariabackup.exe" "$M"/lib/plugin/ha_rocksdb.dll "$M"/bin/*ldb.exe "$M/bin/sst_dump.exe" "$M/bin/myrocks_hotbackup"
for f in mysqld.exe mariadb-install-db.exe mariadb-admin.exe mariadb-upgrade.exe mariadb.exe mysqldump.exe; do
    [[ -f "$M/bin/$f" ]] || { echo "MariaDB's zip has no bin/$f" >&2; exit 1; }
done
mv "$M"/* "$S/mariadb/"

echo "==> WinSW $WINSW_VERSION"
unzip -q -p "$CACHE/winsw.$WINSW_VERSION.nupkg" lib/net461-full/WinSW.NET461.exe > "$S/winsw/WinSW.exe"

echo "==> scripts and launcher"
cp deploy/windows/*.ps1 "$C/scripts/"
shopt -s nullglob
for f in deploy/windows/*.mjs; do cp "$f" "$C/scripts/"; done
shopt -u nullglob
cp deploy/release-keys.pem "$C/scripts/release-keys.pem"
makensis -V2 -DOUTFILE="$C/OrthoClinic.exe" -DVIVERSION="$VIVERSION" deploy/windows/launcher.nsi
# The WinUI shell (decisions/0371) is built on Windows (`dotnet publish`, desktop/OrthoClinic.Desktop/README.md);
# when its output is here it goes to every PC's shell\ and the launcher starts it, else Edge in app mode.
SHELL_PUBLISH=desktop/OrthoClinic.Desktop/publish
if [[ -f "$SHELL_PUBLISH/OrthoClinic.Desktop.exe" ]]; then
    echo "==> WinUI shell from $SHELL_PUBLISH"
    mkdir -p "$C/shell"
    cp -R "$SHELL_PUBLISH/." "$C/shell/"
else
    echo "==> no WinUI shell in $SHELL_PUBLISH (build it on Windows); the launcher uses Edge in app mode"
fi

echo "==> update package"
ZIP="$OUT/ortho-clinic-win-$VERSION.zip"
rm -f "$ZIP"
cp "$STAGE/release-requires.json" "$S/release-requires.json"
(cd "$S" && zip -qr -X "$ZIP" app release-requires.json)
rm "$S/release-requires.json"

echo "==> installer"
EXE="$OUT/OrthoClinicSetup-$VERSION.exe"
makensis -V3 -DVERSION="$VERSION" -DVIVERSION="$VIVERSION" -DSTAGE="$STAGE" -DOUTFILE="$EXE" deploy/windows/installer.nsi

(cd "$OUT" && sha256sum "$(basename "$EXE")" "$(basename "$ZIP")" > SHA256SUMS)
cat "$OUT/SHA256SUMS"
ls -l "$EXE" "$ZIP"
