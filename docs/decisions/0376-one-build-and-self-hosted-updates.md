# 0376 One build for both editions, and updates for self-hosted servers

- Date: 2026-12-01 (owner's message 2026-12-01: «ما فقط یک نسخه می‌سازیم، آپدیت‌ها باید در نسخه اوپن‌سورس و در نسخه
  تحت سرور ما انجام بشه؛ کسی که اپ رو روی سرور خودش راه‌اندازی کرده هم باید بتونه از آپدیت جدید مطلع بشه و
  برنامه‌اش رو آپدیت کنه»). Details decided by the development team under the owner's go 2026-12-01; to review.
- Status: accepted.

## Decision
- **One release command.** scripts/publish-release.sh makes, from one commit, our release and the public edition's:
  the public snapshot, its own built package (always full, since a self-hosted server may skip versions) and a smoke
  start, all before any branch changes, so a failure in either stops both. With `--push` the public edition goes first
  (its repository refusing stops ours too).
- **The public repository** (`bahraniali/Ortho-ERP`, created by the owner): `main` holds the source, one commit per
  version (local branch `public`); `releases` holds the packages in the same layout as our `releases` branch (local
  branch `public-releases`), plus `LATEST.json` (`version`, `notes`, `published_at`), which only moves forward; tags
  `v<version>` name the source commits.
- **Learning of a new version:** a server without Core's agent key (a self-hosted public install) reads `LATEST.json`
  every six hours (server/src/domain/system/publicUpdates.ts, table `public_update_state`, migration 0317) and shows
  whoever has `settings.manage` a notice on «خانه» with the command. A plain GET of a public file: nothing about the
  clinic is sent. `PUBLIC_UPDATES_URL=off` turns it off; another URL points at a mirror.
- **Installing:** the same root command as ours, `sudo ortho-clinic-update [version]`
  (deploy/ortho-clinic-git-update.sh). The public snapshot points its repository at the public one over https, so no
  deploy key is made or shown; everything after the fetch (SHA256SUMS, the server's own signature, the root updater
  with backup, health check and rollback) is unchanged. The public edition's `release-requires.json` requires no other
  Ortho app.
- Operator guide: docs/operations/self-hosted.md (Persian).

## Trust
The same as our own servers' git updates (decisions/0040): GitHub's https and the release's SHA256SUMS. Anyone who can
push to the public repository's `releases` branch can ship to self-hosted servers, so only the owner holds write access.

## To review
- A button in the app that installs the update (through the root updater's request folder) instead of the command.
- Whether release notes written for our clinics read well for self-hosters.
