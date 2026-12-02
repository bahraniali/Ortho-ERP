# 0028 — Health checks, Bale alerts and a restore drill

- Date: 2026-10-25 (owner's scenario, step S9 of the six-viewpoint review: the DevOps view)
- Status: accepted

## Context
Clinics now depend on the clinic server for reminders, payments and the patient app. Until now
nobody learnt that it was down until a doctor called, and nightly backups had never been restored,
so nobody knew they worked. The owner works from a phone and already uses Bale.

## Decision
- **GET /health** (domain/system/health.ts): JSON states only (`ok`/`bad`/`off`) for the
  database, the worker and the disk under STORAGE_DIR; 503 when one of them is bad. Ortho Core
  and ORTHO Lab are reported under `depends` but never make the clinic unhealthy, since each is
  watched on its own. No data, names or counts. `/up` stays for the deploy script.
- **Worker heartbeat:** each tick ends by writing `system_heartbeats` (migration 0025, server-wide,
  no clinic_id); five quiet minutes mean the worker stopped, whether it runs in the web process or
  as `ortho-clinic-cli worker`.
- **One watcher for every app on the server** (`ortho-health-watch`, a systemd timer every two
  minutes): the addresses in /etc/ortho-health-watch.env (clinic /health, Core and lab /up,
  my.ortho.ir). A Bale message when an app goes down (after two failed checks, so one slow answer
  does not page anyone) and when it comes back. The bot token stays on the server, root-only.
- **Restore drill** (`ortho-clinic-restore-drill`): loads the newest backup into a scratch database,
  runs `ortho-clinic-cli drill-check` (tables there, a sample of sealed patient fields open with
  this server's APP_KEY), checks the files archive and that the env copy has the same APP_KEY, then
  drops the scratch database. It touches nothing live and prints no patient data.

## Consequences
- The operator runs the drill by hand monthly and after every key or server change (guide in
  docs/operations/install.md); a failed drill is treated like an outage.
- Alerts need a Bale bot made by the owner; without one the watcher only writes to the journal.
