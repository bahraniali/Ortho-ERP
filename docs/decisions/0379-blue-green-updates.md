# 0379 Blue-green updates with «برگشت»

- Date: 2026-11-30 (server design ops/server-design-2026-11-17.md §7.1 and §10 item 5; owner's go 2026-11-30).
- Status: accepted; built by the development team under the owner's go 2026-11-30.

## Decision
On our own servers (no Hestia) the clinic runs in two slots, ports 3301 and 3302, each a systemd instance
`ortho-clinic@<port>` (deploy/systemd/ortho-clinic@.service) whose link `/srv/ortho-clinic/slots/<port>` names a
release. Nginx reaches the active one through `upstream ortho_clinic` in
/etc/nginx/conf.d/ortho-clinic-upstream.conf. deploy/ortho-clinic-bluegreen.sh does the moves:

- `deploy <release>`: migrations (additive, decisions/0378) while the old slot serves, the new release started in
  the idle slot, switched only after /up answered three times in a row, the old slot stopped 30 s later with its
  link kept. A release that does not answer is stopped and nothing switches (exit 2; the installer rolls back).
- `rollback`: the previous slot's release started again and switched back, seconds long, the database untouched.
- `status`: active port, its release, the previous release.

install-clinic.sh uses it when BLUE_GREEN=yes (the default without Hestia, kept in install.env; refused with
Hestia, whose proxy template points at one port). Release clean-up never removes a release a slot links to. The
root updater (deploy/ortho-clinic-update.sh) takes a request with `action=rollback` and the previous version: it
runs `rollback` only when blue-green is on and that version is the previous slot's, and reports
`no_blue_green`, `not_previous` or `rollback_failed` otherwise. Core's «برگشت به نسخهٔ قبل» writes that request
through the agent.

- The worker's leader lock (decisions/0377) keeps scheduled work single while both slots run.
- Core's agent heartbeat runs in both slots for the 30 s of drain; harmless (the same version wins the next beat).
- Tests: test/blueGreen.test.ts (two fake slots, a broken release, rollback) and test/updaterScript.test.ts.
