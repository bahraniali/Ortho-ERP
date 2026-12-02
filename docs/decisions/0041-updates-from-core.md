# 0041 — Every update from Ortho Core: Core's updates key and release-requires.json

Date: 2026-10-26. Status: accepted; decided by the development team under the owner's go 2026-10-26;
to review (phase 7). Builds on decisions/0030 (the agent and the root updater) and 0040 (releases
from git); both stay.

## Context

Owner, 2026-10-26: «آیا این امکان هست که دکمه آپدیت نرم‌افزارها به core اضافه بشه و با آپلود زیپ هر
برنامه، اون برنامه رو آپدیت کنیم؟ مخصوصا که آپدیت‌ها ممکنه روی برنامه‌های دیگه اثر بگذارد». The owner
chose on a card: an upload in Core **and** Core listing new versions from git itself, with
dependency checks between the apps. After the first install every update goes through Core
(«آپلود بسته» / «نصب»); the server command stays for the first install and emergencies.

Core takes the clinic's release from the `releases` branch (or an owner uploads the same file),
checks it against that folder's `SHA256SUMS` and signs it with **one Ed25519 key of its own**,
Core's updates key. Until now the clinic trusted only its pinned keys
(/etc/ortho-clinic/release-keys.pem: the owner's old GitHub key and this server's own key), so it
would refuse what Core signs.

## Decision

- **Core's updates key is trusted beside the pinned keys, on both sides.** Core's root side writes
  its public half once to `/etc/ortho-core/updates-key.pem` (root:root 0644). The clinic reads that
  file (`CORE_UPDATES_KEY_FILE` overrides the path):
  - the agent (`trustedKeys()` in domain/system/coreUpdates.ts) checks a package against the pinned
    keys plus that file; a missing file means no extra key, the behaviour before this record;
  - the root updater (deploy/ortho-clinic-update.sh) and the installer (deploy/install-clinic.sh)
    check again with the pinned keys plus that file, but only when it is a plain file (no link)
    owned by root and writable by nobody else; otherwise they say so and ignore it. The check is
    one block, the same in both scripts (each runs alone on the server; test/releaseFromCore.test.ts
    checks they agree). The agent does not check the owner: it only decides whether to hand bytes
    over; root, which installs, does.
  - Core's key is never copied into release-keys.pem: rotating it in Core's file is enough.
- **What this trusts.** Whoever controls Core (its owners, its database and APP_KEY) can install
  any release on this clinic server. That is the point of the owner's ask. The guards are in Core:
  `updates.install` for owners only, a password re-entry on «نصب» and on trusting an upload, and
  the audit trail. The clinic keeps its own guards: signature, version inside the package, no
  downgrade, the installer's backup, health check and rollback.
- **A Core on another server:** the operator copies the public key file to the clinic server
  once (docs/operations/install.md, «به‌روزرسانی از Ortho Core»). It is a public key; the only rule is
  that root alone may write it.
- **`release-requires.json`.** The repository root holds the clinic's requirements without a
  version (this release: `{"core": "0.4.0", "ortho_ir": "4.0.0"}`); `scripts/release-requires.mjs`
  checks it (format 1, app `clinic`, known slugs, plain x.y.z, no ranges) and fills in the version.
  `scripts/build-release.sh` puts it inside the package at
  `ortho-clinic-<version>/release-requires.json` (one folder down, where Core looks in a tarball)
  and beside it in release/; `scripts/publish-release.sh` copies it into `releases/<version>/`,
  where `SHA256SUMS` covers it. A wrong file stops the build before it starts. Core refuses an
  install whose requirements do not run and offers «نصب به ترتیب»; the clinic itself does not read
  the file (Core knows what runs where, the clinic does not).
- **For Core's `git_branch` source** (Core's record 0027): repo `bahraniali/Ortho-Management-System`,
  branch `releases`, asset `ortho-clinic-{version}.tar.gz`, format `detached_sig` (raw Ed25519 over
  the whole tar.gz, sent in `X-Release-Signature`). The asset's line in `SHA256SUMS` is
  `<sha256>  ortho-clinic-<version>.tar.gz`. An upload in Core is that same file.
- **The hand-off is unchanged.** A package Core signed travels exactly as before: agent check →
  `shared/update-request` → root updater → the installer copy. A test takes the tar.gz
  build-release.sh makes, signs it as Core does and runs it through the agent and the root updater
  with only Core's key able to verify it.

## Consequences

- The first install of this version goes through the server command with the fetched installer
  (decisions/0040, the 0.5.0 notes), which brings the new root updater and installer; from then on
  Core's orders work as soon as Core's key file is on the server.
- decisions/0030's "panel upload does not exist in the clinic" now has its answer in Core: the
  upload happens there, never in the clinic's web app.
- Changes to the installer, units or backup scripts still reach a server only through
  `sudo ortho-clinic-update <version> --installer` (decisions/0030): the root updater runs the
  installer copy it has, never one from a package.
- An emergency without Core: `sudo ortho-clinic-update <version>` (decisions/0040) still works and
  signs with the server's own key.
- Phase-7 review (2026-10-26): Core's one key signs every app's packages and a detached signature
  covers bytes only, so the root updater installs a package that only Core's key verifies when its
  `ortho-clinic-<version>/release-requires.json` names `clinic` and the requested version
  (`not_clinic` otherwise); a pinned key's signature is taken as before. Core's key file also
  counts only when its folder is root's and not group- or world-writable (both scripts).
