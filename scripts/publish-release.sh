#!/usr/bin/env bash
# Publishes a release of Ortho Clinic to git instead of GitHub releases (decisions/0040): GitHub
# Actions does not run (owner 2026-10-25: «آپدیت نسخه‌ها رو مستقیم در سرور انجام می‌دیم. ولی
# ورژن کنترل در گیت باشه»), and the server can fetch from git over SSH but has no npm.
#
#   scripts/publish-release.sh <version> [--commit <rev>] [--remote <name or url>] [--public-remote <url>] [--push] [--no-smoke]
#
# Names and flags follow Ortho Core's scripts/publish-release.sh, so one pattern serves every app.
#
# In order:
#   1. checks that <rev> (default HEAD) carries <version> in package.json and
#      server/package.json and its notes docs/releases/<version>.md;
#   2. builds from a clean checkout of that commit (git worktree, npm ci, scripts/build-release.sh),
#      never from the working tree, so what ships is exactly what the commit holds; before the build
#      the same checkout must pass `npm run typecheck` and `npm test` (the tests need the MariaDB
#      test database, see docs/DEVELOPING.md). There is no flag to skip them: with GitHub Actions gone this is
#      the only gate between a commit and a clinic (decisions/0048);
#   3. starts the built release as production would (scripts/smoke-start.sh on the tar.gz; needs
#      a MariaDB database it may migrate, DB_* as for the tests) unless --no-smoke;
#   4. adds the folder <version>/ to the orphan branch `releases`: the release tar.gz and its
#      .sha256, release-requires.json (the versions of other apps it needs, decisions/0041; Ortho
#      Core reads it beside SHA256SUMS), deps.json (the libraries' hash and base; a version whose
#      libraries did not change since the one before is published light, decisions/0222), installer/ (the scripts the server runs with --installer),
#      NOTES.md, SOURCE (the commit) and SHA256SUMS over every file. It refuses a version that is already there and
#      never deletes or changes an older folder. The branch root carries a copy of
#      deploy/ortho-clinic-git-update.sh, deploy/release-keys.pem and a README, for the first install on a server that has
#      no update command yet (replaced by each publish, never a version folder);
#   5. tags the source commit v<version> (annotated);
#   6. makes the public edition of the same commit (scripts/public-snapshot.mjs: the private parts
#      out, its purity gate, typecheck and build), builds and starts its own release package, and
#      adds its source as one new commit on the local branch `public` (tagged public/v<version>)
#      and its package on `public-releases` in the same layout as `releases`, with LATEST.json at
#      the root for self-hosted servers (decisions/0376). Both editions go out with every release,
#      never one alone (owner's decisions 2026-12-01); the public history is only these release
#      commits, never the private history (owner's decision 2026-11-18, decisions/0374);
#      this step runs before any branch changes, so a failing public edition stops the release;
#   7. only with --push, the owner's last step («نسخه بساز»): first the public edition to
#      --public-remote (default the public repository bahraniali/Ortho-ERP: `public` → main,
#      `public-releases` → releases, tag v<version>), then `releases` and the tag to <remote>
#      (default origin); never any other branch.
#
# The server then runs `sudo ortho-clinic-update <version>` (deploy/ortho-clinic-git-update.sh).
# Unsigned on purpose: the signing key that used to live in GitHub is not here; the server signs
# with its own key after checking SHA256SUMS (what that trusts: decisions/0040).
#
# Never: build from uncommitted files, rewrite the releases branch, move an existing tag, push
# without --push.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION=""
SOURCE=HEAD
REMOTE=origin
SMOKE=yes
PUSH=""
PUBLIC_REMOTE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --commit) SOURCE="$2"; shift 2 ;;
    --remote) REMOTE="$2"; shift 2 ;;
    --public-remote) PUBLIC_REMOTE="$2"; shift 2 ;;
    --push) PUSH=yes; shift ;;
    --no-smoke) SMOKE=""; shift ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) VERSION="$1"; shift ;;
  esac
done
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$ ]] || { echo "usage: scripts/publish-release.sh <version> [--commit <rev>] [--remote <name or url>] [--public-remote <url>] [--push] [--no-smoke]" >&2; exit 2; }
cd "$ROOT"
BRANCH=releases
TAG="v$VERSION"
PUBLIC_BRANCH=public
PUBLIC_RELEASES=public-releases
PUBLIC_TAG="public/v$VERSION"
# The public repository (decisions/0376): its main is the public edition's source, its releases branch the packages.
PUBLIC_REPOSITORY=bahraniali/Ortho-ERP
PUBLIC_REMOTE="${PUBLIC_REMOTE:-https://github.com/$PUBLIC_REPOSITORY.git}"
COMMIT="$(git rev-parse --verify "$SOURCE^{commit}")"
# Release commits and tags carry the build's name, never whoever or whatever ran the script: the public repository's
# history is read by everyone (owner's request 2026-12-01: no traces of the tools used to write the code).
export GIT_AUTHOR_NAME="Ortho Clinic build" GIT_AUTHOR_EMAIL="build@ortho.local"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

version_at() { git show "$COMMIT:$1" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version'; }
[[ "$(version_at package.json)" == "$VERSION" && "$(version_at server/package.json)" == "$VERSION" ]] \
  || { echo "!! $COMMIT does not carry version $VERSION in package.json and server/package.json." >&2; exit 1; }
git cat-file -e "$COMMIT:docs/releases/$VERSION.md" 2>/dev/null || { echo "!! docs/releases/$VERSION.md (the notes) is missing at $COMMIT." >&2; exit 1; }
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  [[ "$(git rev-parse "$TAG^{commit}")" == "$COMMIT" ]] || { echo "!! $TAG already names another commit." >&2; exit 1; }
fi
# The remote's branch first, as in Ortho Core's publish-release.sh (phase-6 review 2026-10-26): its
# commits come in (fast-forward only), so a version never lands on a stale branch and a version
# published from another checkout stops here, before the build.
if git ls-remote --exit-code --heads "$REMOTE" "$BRANCH" >/dev/null 2>&1; then
  git fetch -q "$REMOTE" "refs/heads/$BRANCH"
  THEIRS="$(git rev-parse FETCH_HEAD)"
  if ! git rev-parse -q --verify "refs/heads/$BRANCH" >/dev/null || git merge-base --is-ancestor "refs/heads/$BRANCH" "$THEIRS"; then
    git update-ref "refs/heads/$BRANCH" "$THEIRS"
  elif ! git merge-base --is-ancestor "$THEIRS" "refs/heads/$BRANCH"; then
    echo "!! The local and the remote $BRANCH branches have parted; sort that out first." >&2; exit 1
  fi
fi
if git rev-parse -q --verify "refs/tags/$PUBLIC_TAG" >/dev/null; then
  echo "!! The public edition of $VERSION is already made ($PUBLIC_TAG); it is never replaced." >&2; exit 1
fi
if git rev-parse -q --verify "refs/heads/$BRANCH" >/dev/null && git cat-file -e "$BRANCH:$VERSION" 2>/dev/null; then
  echo "!! $VERSION is already on the $BRANCH branch; a published version is never replaced." >&2; exit 1
fi

STAGE="$(mktemp -d)"
cleanup() {
  git -C "$ROOT" worktree remove --force "$STAGE/src" >/dev/null 2>&1 || true
  git -C "$ROOT" worktree remove --force "$STAGE/rel" >/dev/null 2>&1 || true
  git -C "$ROOT" worktree remove --force "$STAGE/pub" >/dev/null 2>&1 || true
  git -C "$ROOT" worktree remove --force "$STAGE/pubrel" >/dev/null 2>&1 || true
  rm -rf "$STAGE"
}
trap cleanup EXIT

echo "==> Clean checkout of $COMMIT"
git worktree add -q --detach "$STAGE/src" "$COMMIT"
(cd "$STAGE/src" && npm ci --no-audit --no-fund --loglevel=error)
echo "==> Typecheck and tests of $COMMIT"
(cd "$STAGE/src" && npm run typecheck && npm test) || { echo "!! $COMMIT does not pass its typecheck or tests; nothing was published." >&2; exit 1; }
# The libraries of the newest version already published below this one (decisions/0222): when they
# are the same, build-release.sh makes a light package that reuses them.
PREVIOUS_DEPS=()
if git rev-parse -q --verify "refs/heads/$BRANCH" >/dev/null; then
  PREV="$( { git ls-tree --name-only "$BRANCH"; echo "$VERSION"; } | grep -E '^[0-9]+\.[0-9]+\.[0-9]+' | sort -V | grep -B1 -x -F "$VERSION" | head -n1)"
  if [[ "$PREV" != "$VERSION" ]] && git cat-file -e "$BRANCH:$PREV/deps.json" 2>/dev/null; then
    git show "$BRANCH:$PREV/deps.json" > "$STAGE/previous-deps.json"
    PREVIOUS_DEPS=(--previous-deps "$STAGE/previous-deps.json")
    echo "    The libraries of $PREV are compared"
  fi
fi
(cd "$STAGE/src" && bash scripts/build-release.sh --version "$VERSION" "${PREVIOUS_DEPS[@]}")
REL="$STAGE/src/release/ortho-clinic-$VERSION.tar.gz"
(cd "$(dirname "$REL")" && sha256sum -c "$(basename "$REL").sha256" >/dev/null)

if [[ -n "$SMOKE" ]]; then
  echo "==> Starting the built release"
  # A light package has no libraries of its own: its full twin (never published) is what starts.
  FULL="$STAGE/src/release/full/ortho-clinic-$VERSION.tar.gz"
  if [[ -f "$FULL" ]]; then bash "$STAGE/src/scripts/smoke-start.sh" "$FULL"; else bash "$STAGE/src/scripts/smoke-start.sh" "$REL"; fi
fi

# The public edition is made, built and started before any branch changes, so a snapshot that fails
# its gate, its build or its start stops the whole release: the two editions always go out together
# (owner's decisions 2026-12-01: «هر دو نسخه با هم», «ما فقط یک نسخه می‌سازیم»; decisions/0374, 0376).
echo "==> Public edition of $COMMIT"
mkdir "$STAGE/public"
(cd "$STAGE/src" && node scripts/public-snapshot.mjs "$STAGE/public") || { echo "!! The public edition of $COMMIT does not pass its gate; nothing was published." >&2; exit 1; }
# Built in a copy, so the source that goes to the public repository holds no node_modules or build output. Always a
# full package: a self-hosted server may skip versions, so it never relies on an earlier one's libraries.
cp -a "$STAGE/public" "$STAGE/public-build"
(cd "$STAGE/public-build" && npm ci --no-audit --no-fund --loglevel=error) \
  || { echo "!! The public edition of $COMMIT does not install; nothing was published." >&2; exit 1; }
# Its own test suite, as its repository's CI runs it: a test of what only the kit does fails there, and the snapshot
# must drop it (PRIVATE in public-snapshot.mjs). Own database prefix, so it never shares the private run's databases.
echo "==> Tests of the public edition"
(cd "$STAGE/public-build" && TEST_DB_DATABASE=ortho_clinic_pub npm test) \
  || { echo "!! The public edition of $COMMIT fails its tests; nothing was published." >&2; exit 1; }
(cd "$STAGE/public-build" && bash scripts/build-release.sh --version "$VERSION") \
  || { echo "!! The public edition of $COMMIT does not build; nothing was published." >&2; exit 1; }
PUBLIC_REL="$STAGE/public-build/release/ortho-clinic-$VERSION.tar.gz"
if [[ -n "$SMOKE" ]]; then
  echo "==> Starting the public edition's release"
  bash "$STAGE/public-build/scripts/smoke-start.sh" "$PUBLIC_REL"
fi

# add_version <worktree> <branch> <source checkout> <package> <source commit> <tag>: the version's folder (package,
# checksums, requirements, installer scripts, notes, SHA256SUMS) and the branch root's first-install copy of the
# update command, committed on <branch>. The same layout for both editions, so one update command reads either.
add_version() {
  local wt="$1" branch="$2" src="$3" rel="$4" source="$5" tag="$6"
  if git rev-parse -q --verify "refs/heads/$branch" >/dev/null; then
    git worktree add -q "$wt" "$branch"
  else
    git worktree add -q --detach "$wt" "$COMMIT"
    git -C "$wt" checkout -q --orphan "$branch"
    git -C "$wt" rm -rq --cached . && find "$wt" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
  fi
  cat > "$wt/README.md" <<'README'
# Ortho Clinic releases

Built releases, one folder per version, added by `scripts/publish-release.sh` from a commit of the
main history (its hash is in `<version>/SOURCE`, its tag is `v<version>`). Never edit or delete a
folder here. A server installs one with `sudo ortho-clinic-update <version>`
(docs/operations/install.md «به‌روزرسانی از git», decisions/0040).

First time on a server without that command: clone this branch (`--sparse` checks out only this
folder's files) and run `sudo bash ortho-clinic-git-update.sh <version> --domain <domain> --email <email>`.
README
  # With the pinned keys beside it, so a first install keeps trusting the owner's key too.
  cp "$src/deploy/ortho-clinic-git-update.sh" "$src/deploy/release-keys.pem" "$wt/"
  local d="$wt/$VERSION"
  mkdir -p "$d/installer"
  cp "$rel" "$rel.sha256" "$(dirname "$rel")/release-requires.json" "$(dirname "$rel")/deps.json" "$d/"
  cp -R "$src/deploy/install-clinic.sh" "$src/deploy/ortho-clinic-backup.sh" "$src/deploy/ortho-clinic-restore-drill.sh" "$src/deploy/ortho-health-watch.sh" \
    "$src/deploy/ortho-clinic-update.sh" "$src/deploy/ortho-clinic-git-update.sh" "$src/deploy/ortho-clinic-bluegreen.sh" \
    "$src/deploy/release-keys.pem" "$src/deploy/systemd" "$src/deploy/mirror" "$d/installer/"
  cp "$src/docs/operations/install.md" "$d/installer/README.md"
  cp "$src/docs/releases/$VERSION.md" "$d/NOTES.md"
  echo "$source" > "$d/SOURCE"
  (cd "$d" && find . -type f ! -name SHA256SUMS | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum > SHA256SUMS)
  git -C "$wt" add -f README.md ortho-clinic-git-update.sh release-keys.pem "$VERSION"
  git -C "$wt" commit -q -m "Ortho Clinic $VERSION

Built from $source ($tag) by scripts/publish-release.sh."
  echo "    $(git -C "$wt" rev-parse --short HEAD) on $branch: $(du -sh "$d" | cut -f1) in $VERSION/"
}

echo "==> Adding $VERSION to the $BRANCH branch"
add_version "$STAGE/rel" "$BRANCH" "$STAGE/src" "$REL" "$COMMIT" "$TAG"
if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  git tag -a "$TAG" -m "Ortho Clinic $VERSION" "$COMMIT"
  echo "    Tagged $TAG on $COMMIT"
fi

echo "==> Adding the public edition's source of $VERSION to the $PUBLIC_BRANCH branch"
if git rev-parse -q --verify "refs/heads/$PUBLIC_BRANCH" >/dev/null; then
  git worktree add -q "$STAGE/pub" "$PUBLIC_BRANCH"
elif git fetch -q "$PUBLIC_REMOTE" main 2>/dev/null; then
  # The public repository was opened on GitHub with a first commit (licence and readme), so the first version
  # goes on top of it: the push to its main stays a fast-forward and never rewrites what is there.
  git branch -q "$PUBLIC_BRANCH" FETCH_HEAD
  git worktree add -q "$STAGE/pub" "$PUBLIC_BRANCH"
else
  git worktree add -q --detach "$STAGE/pub" "$COMMIT"
  git -C "$STAGE/pub" checkout -q --orphan "$PUBLIC_BRANCH"
fi
# The whole tree is replaced, so a file the release dropped is dropped in public too.
git -C "$STAGE/pub" rm -rqf --cached . >/dev/null 2>&1 || true
find "$STAGE/pub" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -a "$STAGE/public/." "$STAGE/pub/"
git -C "$STAGE/pub" add -A .
git -C "$STAGE/pub" commit -q --allow-empty -m "Ortho Clinic $VERSION"
PUBLIC_COMMIT="$(git -C "$STAGE/pub" rev-parse HEAD)"
git tag -a "$PUBLIC_TAG" -m "Ortho Clinic $VERSION (public edition)" "$PUBLIC_COMMIT"
echo "    $(git rev-parse --short "$PUBLIC_COMMIT") on $PUBLIC_BRANCH, tagged $PUBLIC_TAG"

echo "==> Adding the public edition's release of $VERSION to the $PUBLIC_RELEASES branch"
add_version "$STAGE/pubrel" "$PUBLIC_RELEASES" "$STAGE/public" "$PUBLIC_REL" "$PUBLIC_COMMIT" "$TAG"
# What a self-hosted server reads to learn of this version (server/src/domain/system/publicUpdates.ts). Only ever
# moves forward: an older version published later (a fix to an old line) does not take it back.
LATEST_NOW="$(git -C "$STAGE/pubrel" show HEAD:LATEST.json 2>/dev/null | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version' 2>/dev/null || echo 0.0.0)"
if [[ "$(printf '%s\n%s\n' "$LATEST_NOW" "$VERSION" | sort -V | tail -n1)" == "$VERSION" ]]; then
  printf '{"version":"%s","notes":"https://github.com/%s/blob/%s/%s/NOTES.md","published_at":"%s"}\n' \
    "$VERSION" "$PUBLIC_REPOSITORY" releases "$VERSION" "$(date -u +%FT%TZ)" > "$STAGE/pubrel/LATEST.json"
  git -C "$STAGE/pubrel" add LATEST.json
  git -C "$STAGE/pubrel" commit -q --amend --no-edit
fi

if [[ -n "$PUSH" ]]; then
  # The public edition first: if its repository refuses, our own servers do not get the version either.
  echo "==> Pushing the public edition to $PUBLIC_REMOTE"
  git push "$PUBLIC_REMOTE" "refs/heads/$PUBLIC_BRANCH:refs/heads/main" "refs/heads/$PUBLIC_RELEASES:refs/heads/releases" "refs/tags/$PUBLIC_TAG:refs/tags/$TAG"
  echo "==> Pushing $BRANCH and $TAG to $REMOTE"
  git push "$REMOTE" "refs/heads/$BRANCH:refs/heads/$BRANCH" "refs/tags/$TAG:refs/tags/$TAG"
else
  echo "Not pushed. The owner's last step: git push $REMOTE $BRANCH $TAG && git push $PUBLIC_REMOTE $PUBLIC_BRANCH:main $PUBLIC_RELEASES:releases $PUBLIC_TAG:$TAG"
fi
echo "On the server: sudo ortho-clinic-update $VERSION"
