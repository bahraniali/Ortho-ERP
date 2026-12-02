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
