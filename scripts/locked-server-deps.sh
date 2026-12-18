#!/usr/bin/env bash
# Installs the server's production libraries for a release, exactly as the committed package-lock.json
# pins them: the versions the tests ran on (security review 2026-12-18, owner's go).
#
#   scripts/locked-server-deps.sh <destination node_modules> [extra npm flags, e.g. --os=win32 --cpu=x64]
#
# Used by build-release.sh (Linux) and build-windows.sh (win32-x64). It runs `npm ci --omit=dev --workspace server`
# in a scratch copy of the workspace's package.json files and the lockfile, never in the repository, and never runs
# install scripts (--ignore-scripts). The `npm install --no-package-lock` it replaces took the newest versions in
# range, so a signed release could ship libraries nobody had tested (wasm-feature-detect 1.10.0, decisions/0285,
# was one).
#
# npm hoists every library to the workspace root; they go to <destination> as one folder, the layout the
# installers expect (server/node_modules). A library the lockfile nests under server/node_modules would need both
# levels kept apart, so the script stops rather than flatten it wrongly. Workspace links (the plugin SDK, the
# odontogram) are dropped: the server never loads them in production.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:?usage: locked-server-deps.sh <destination node_modules> [npm flags]}"
shift
[[ ! -e "$DEST" ]] || { echo "$DEST exists already" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$WORK/"
for ws in $(node -p 'require(process.argv[1]).workspaces.join(" ")' "$ROOT/package.json"); do
    mkdir -p "$WORK/$ws"
    cp "$ROOT/$ws/package.json" "$WORK/$ws/"
done

(cd "$WORK" && npm ci --omit=dev --workspace server --ignore-scripts --no-audit --no-fund --loglevel=error "$@")

[[ ! -d "$WORK/server/node_modules" ]] || { echo "package-lock.json nests libraries under server/node_modules: keep both levels in the release" >&2; exit 1; }
find "$WORK/node_modules" -mindepth 1 -maxdepth 2 -type l -not -path '*/.bin/*' -delete
find "$WORK/node_modules" -mindepth 1 -maxdepth 1 -type d -empty -delete
# npm's hidden lockfile (node_modules/.package-lock.json) is what scripts/deps-layer.mjs hashes (decisions/0222):
# keep only the libraries the folder holds, as a plain install lists them, so the workspaces' own entries (their
# version changes with every release) and the dropped links never make two equal library sets look different.
node -e '
  const fs = require("fs");
  const file = process.argv[1];
  const lock = JSON.parse(fs.readFileSync(file, "utf8"));
  lock.packages = Object.fromEntries(Object.entries(lock.packages).filter(([p, info]) => p.startsWith("node_modules/") && !info.link));
  fs.writeFileSync(file, JSON.stringify(lock, null, 2) + "\n");
' "$WORK/node_modules/.package-lock.json"
mv "$WORK/node_modules" "$DEST"
