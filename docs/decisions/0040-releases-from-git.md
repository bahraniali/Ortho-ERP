# 0040 — Releases from git while GitHub Actions does not run

Date: 2026-10-26. Status: accepted; decided by the development team under the owner's go 2026-10-25;
to review (phase 6). Changes how releases reach a server; decisions/0030 (the root updater) stays.
Since decisions/0041 (phase 7) this command is for the first install and emergencies; later
updates come from Ortho Core.

## Context

Owner, 2026-10-25: «حساب گیت‌هاب به محدودیت رسید. آپدیت نسخه‌ها رو مستقیم در سرور انجام می‌دیم.
ولی ورژن کنترل در گیت باشه». GitHub Actions no longer runs (private repositories, minutes used
up): no CI, no release assets, no signing with the RELEASE_SIGNING_KEY secret. The Iranian server
reaches GitHub over SSH (my.ortho.ir already pulls a branch with a read-only deploy key), but
nothing from abroad reaches the server and the npm registry may be unreachable from it. So the
server must not build or run npm.

## Decision

- **Build in the development team, from a commit.** `scripts/publish-release.sh <version>` checks
  that the commit carries the version (package.json, server/package.json) and its notes
  (docs/releases/<version>.md), builds in a clean `git worktree` of it (`npm ci`,
  `scripts/build-release.sh`: the same tar.gz CI built), starts the built bundle with
  `scripts/smoke-start.sh <tar.gz>` and tags the commit `v<version>`.
- **Publish to git, not to GitHub releases.** The same script adds `<version>/` to the orphan
  branch `releases`: `ortho-clinic-<version>.tar.gz` and `.sha256`, `installer/` (the deploy
  scripts, systemd units and release-keys.pem), `NOTES.md`, `SOURCE` (the commit) and
  `SHA256SUMS` over every file, plus a copy of the update command and a README at the branch root
  for a first install. A published folder is never replaced or deleted. It pushes only with
  `--push` (to `--remote`, default origin), the owner's last step.
- **The server pulls and installs over the existing path.** `sudo ortho-clinic-update [version]`
  (the root updater execs `deploy/ortho-clinic-git-update.sh`, kept in
  /usr/local/lib/ortho-clinic-installer, unless systemd starts it with `--request`): a shallow, sparse clone of that one folder over
  `ssh.github.com:443` with a read-only deploy key and GitHub's pinned host key; every file checked
  against SHA256SUMS (and no unlisted file), the tar.gz against its .sha256, the version inside the
  package; no downgrade. Then it signs the package (below) and drops it with a `request` (id
  `local-<UTC time>`) into `shared/update-request` and starts `ortho-clinic-update.service`, the
  root updater of decisions/0030, which checks everything again and runs the installer: backup,
  switch, health check, automatic rollback. `--installer` runs the fetched version's own
  `install-clinic.sh` instead, for a release that changes the installer, units or scripts; so do
  `--reinstall` (the same or an older version, which the updater refuses) and a server without the
  updater or its install.env (then `--domain`/`--email`). No version means the newest; `--list`
  shows the published ones. Names and flags follow Ortho Core's `ortho-core-update` (Core
  decisions/0026) so the operator learns one pattern; the clinic differs only where it must
  (signing in the command rather than SIGN_ON_SERVER in the installer, because the root updater
  is the one install path, decisions/0030).
- **Signatures stay required; the key is the server's own.** The updater and installer keep
  refusing unsigned packages. `sudo ortho-clinic-update --keys` (also run by the installer, quietly)
  makes the deploy key (/root/.ssh/ortho-clinic-releases) and an Ed25519 signing key
  (/root/ortho-clinic-signing/release-key.pem, root only) once, pins the signing key's public half in
  /etc/ortho-clinic/release-keys.pem next to the keys already there, and prints only public halves.
  The operator sends the signing key's public half to be added to `deploy/release-keys.pem`, as the
  lab already does with SIGN_ON_SERVER (owner's choice 2026-10-18 for the lab).
- **What this trusts.** The repository as GitHub serves it to the deploy key, plus the checksums in
  the same commit: anyone who can push to the `releases` branch can ship a release to the server.
  The server's signature proves only that this server's root took the release from git; it is not
  an offline signature by the release's author. Same trust as my.ortho.ir's pull; it replaces the
  GitHub-held signing key, which no longer signs anything while Actions is off.
- **Core** (the smallest sound step): the operator command is the update path for now. Core keeps
  showing the version from each heartbeat, so it sees «updated on the server» within a minute. The
  agent never reports a `local-` id to Core (`isLocalUpdate` in domain/system/coreUpdates.ts): Core
  never ordered it and would refuse it on every sync. Core's «به‌روزرسانی‌ها» GitHub-release source
  and the agent's download path stay as they are for when Actions returns.

## Consequences

- One manual step per server to start: the deploy key added in GitHub (read-only), then the first
  run of the branch root's `ortho-clinic-git-update.sh` with `--domain`/`--email` (docs/operations/install.md, «به‌روزرسانی از git»). After that one command per
  release.
- .github/workflows stay in the repository but do not run; nothing depends on them now.
- The `releases` branch grows by one bundle per version (0.5.0: 3.8 MB); the server fetches only the
  folder it installs.
- A request from this command and one from the agent cannot both wait: each refuses while a
  `request` is in the folder.

## Across the apps (phase-6 review, 2026-10-26)

Every app takes releases from git the same way: a `releases` orphan branch with one folder per
version and `SHA256SUMS`, fetched as root with a read-only deploy key over ssh.github.com:443,
GitHub's ed25519 host key pinned (`AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl`,
`StrictHostKeyChecking=yes`), checked, signed with the server's own key by the installed command,
then handed to the app's existing install path. The table is the same in every app's record; the
differences in it are deliberate.

| | Command | No version | Other flags | Hands the release to |
| --- | --- | --- | --- | --- |
| Core | `ortho-core-update` | newest | `--list`, `--reinstall`, `--domain/--email` (first install) | the fetched `install-core.sh` |
| Clinic | `ortho-clinic-update` | newest | `--list`, `--reinstall`, `--installer`, `--keys`/`--key`, `--domain/--email` | the root updater through `shared/update-request` (the fetched installer for `--installer`, `--reinstall` and a first install) |
| Lab | `ortho-lab-update` | newest | `--list`, `--installer <v>`, `--key` (no `--reinstall`: the lab's updater never reinstalls or downgrades) | the lab updater's inbox, as the panel does |
| Ortho.ir | `ortho-ir-update` | newest | `--list`, `--reinstall`, `--no-wait`, `--key` | the root updater through `shared/update-request` |
| Smile | `ortho-smile-update` | newest | `--list`, `--reinstall`, `--rollback`, `--domain/--email` | the fetched `install-smile.sh` |
| Space | `ortho-space-update` | refused (a version is required) | `--list` | the panel's quarantine (`cli release:import`); a super admin runs «بررسی پیش از نصب» and «نصب» |
| my | none | — | — | no releases branch: `scripts/publish-site.sh` force-pushes the built site to `site`, the server's pull timer copies it |

| | Deploy key | GitHub host key | Signing key (root only) |
| --- | --- | --- | --- |
| Core | /root/.ssh/ortho-core-releases | /etc/ortho-core/github_known_hosts | /root/ortho-core-signing/release.pem |
| Clinic | /root/.ssh/ortho-clinic-releases | /etc/ortho-clinic/github_known_hosts | /root/ortho-clinic-signing/release-key.pem |
| Lab | /root/.ssh/ortho-lab-releases | /etc/ortho-lab/github_known_hosts | /root/ortho-lab-signing/release-key.pem (owner's choice 2026-10-18) |
| Ortho.ir | /root/.ssh/ortho-ir-releases | /etc/ortho-ir/github_known_hosts | /root/ortho-ir-signing/release.pem |
| Smile | /root/.ssh/ortho-smile-releases | /etc/ortho-smile/github_known_hosts | /root/ortho-smile-signing/release.pem |
| Space | /root/.ssh/ortho-space-releases | /etc/ortho-space-update.known_hosts | /root/ortho-space-signing/release-key.pem |

Folder `<version>/` on `releases`: Core, Ortho.ir and Smile hold the installer bundle
`ortho-<app>-installer-<v>.tar.gz`, `NOTES.md`, `SOURCE` and `SHA256SUMS`. The clinic holds the
release tar.gz with its `.sha256` and the installer scripts unpacked in `installer/` (so the
command can sparse-fetch one folder and check every file against `SHA256SUMS`). The lab and Space
hold their updater's unsigned ZIP and the installer ZIP, because their updaters take only that
format. `scripts/publish-release.sh <version>` takes `--commit`, `--remote`, `--push` and
`--no-smoke` everywhere except Space (HEAD only, `--bundle-dir`), and starts from the remote's
`releases` branch (fast-forward only) before it builds.

Why the hand-offs differ: Space keeps the panel as the one place an install is approved (owner
2026-10-22); the lab keeps its separate updater user and its full backup (the 2.x line); the
clinic and Ortho.ir already had a root updater behind a path unit for Core's orders
(decisions/0030 in each), so the command reuses it; Core has no root updater (it is not updated
by Core), and Smile's (ortho-smile-core-update, Smile decisions/0004) shares its lock with the
command, which runs the installer directly as Core's does.
