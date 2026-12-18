# Release notes

One file per version, `<version>.md` (for example `0.5.0.md`), in Persian for the operator, with a
short technical list at the end. It goes in the same pull request as the version bump in
`package.json` and `server/package.json`. Bump the version only when the owner asks for a release
(«نسخه بساز»).

Since 0.5.0 a release is published to git, not to GitHub releases (decisions/0040): after the merge,
`scripts/publish-release.sh <version>` builds that commit, adds `<version>/` to the `releases`
branch and tags it; `--push` (to origin) is the owner's last step. The server installs it with
`sudo ortho-clinic-update <version>`. The GitHub workflows (.github/workflows/release.yml) do not
run while Actions is off.

A package's server libraries are exactly the committed `package-lock.json`'s (security review
2026-12-18): scripts/build-release.sh and scripts/build-windows.sh call scripts/locked-server-deps.sh,
which runs `npm ci --omit=dev --workspace server --ignore-scripts` on a scratch copy of the
workspace's package.json files and the lockfile (Windows adds `--os=win32 --cpu=x64`). Update a
library through the lockfile (`npm update <pkg>`) and run the tests before a release, never only
in the build. The first package built this way may differ from the last published one's libraries,
so it is a full package (deps.json hash, decisions/0222).
