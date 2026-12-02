# 0030 — The Ortho Core agent: heartbeat, settings from Core and updates with a root updater

- Date: 2026-10-25 (phase 2 of the roadmap: connect every app to Core)
- Status: accepted; the points marked "decided by the development team under the owner's go
  2026-10-25; to review" were taken without asking, as the owner said to build to the end
- Number: 0030 (renumbered at the phase-2 merge; the sign-in record written at the same time
  is 0031). Both use `config.core` (one `ORTHO_CORE_URL`)

## Context
Ortho Core is now the Ortho team's control plane (Core decisions/0015, 0016, 0020): it shows
each app's health and version, holds the settings the team sets for each app and lists signed
releases the team can install with «نصب». The servers are in Iran and only reach out, so Core
never calls an app: each app runs an agent that pulls (owner's rule 2026-10-25). Core ships the
agent as the **kit**, which every app copies byte for byte.

## Decision
- **Kit copy** in `server/src/kit` (sync with `node <core>/kit/scripts/sync.mjs server/src/kit`,
  never edited here). `test/kitCopy.test.ts` checks it against its manifest in CI, and against
  Core's current kit with Core's `check-copy.mjs` where Core is checked out next to the clinic.
- **Configuration** (decided by the development team under the owner's go 2026-10-25; to review):
  `ORTHO_CORE_URL` (default https://core.ortho.ir) and `ORTHO_CORE_AGENT_KEY` in `.env`. An empty
  key leaves the agent off and the clinic works exactly as before. Both are bootstrap values,
  like DB_*, APP_KEY and PORT: never taken from Core.
- **Where it runs:** one agent per server, in the process that runs the worker (the web process
  with RUN_WORKER=true, else `cli worker`), `domain/system/coreAgent.ts`.
- **Heartbeat** every minute (`domain/system/agentReport.ts`): the version, /health's checks
  (`database`, `worker`, `disk`, and `depends_core`, `depends_lab`: Core's agent API accepts only
  snake_case names, so not the kit's `depends.<name>`), plus `core_settings`, `restart_needed`
  and `updater`; and real counts only: clinics, staff, active_users_24h (staff who signed in in
  the last 24 hours), patients, appointments_today, app_patients, queue_notices, queue_timers,
  queue_depth, disk_free_mb. Counts, never names or ids.
- **Settings from Core** (`domain/system/coreSettings.ts`, migration 0027 `core_settings`):
  - the keys of the clinic's schema in Core: SMS_DRIVER, SMS_API_KEY, SMS_OTP_TEMPLATE,
    ZARINPAL_SANDBOX, LAB_DRIVER, LAB_URL, LAB_SECRET, LAB_APP_ORIGINS, SPACE_URL, SPACE_SECRET,
    SESSION_LIFETIME; any other key is ignored;
  - a value set in Core wins over `.env`; a key Core leaves unset falls back to `.env`
    (decided by the development team under the owner's go 2026-10-25; to review);
  - the whole set is checked first; one bad value refuses the version (not confirmed to Core,
    `core_settings: bad` in the heartbeat) and nothing changes. SMS_DRIVER=log is refused in
    production, as main.ts refuses it from `.env`;
  - the last applied set is kept in the database (one row, sealed with APP_KEY because it holds
    secrets) and laid over `.env` at start before the web app is built, so a restart while Core
    is away keeps it. A database row, not a file: the database is already backed up and the
    restore drill already checks sealed values;
  - every key applies at once (the code reads `config` on each use) except SESSION_LIFETIME,
    read by the session store when the app is built: it is stored, confirmed, and the heartbeat
    says `restart_needed: bad` until the service restarts. The clinic does not restart itself
    (a restart drops in-flight requests; the team chooses when).
- **Updates** (`domain/system/coreUpdates.ts`, `deploy/ortho-clinic-update.sh`):
  - the agent reports `installing`, downloads the package with the kit, which checks Core's
    SHA-256 and the Ed25519 signature over the whole tar.gz (`detached_sig`, the clinic's format)
    against the keys the installer pinned in /etc/ortho-clinic/release-keys.pem, and that the
    version is newer; then it drops the package, its signature and a `request` file into
    `/srv/ortho-clinic/shared/update-request`;
  - a **root systemd path unit** (`ortho-clinic-update.path`) sees `request` and starts
    `ortho-clinic-update.service`, which copies the files into a root-only folder without
    following links, verifies the signature again with the pinned keys (none pinned = no
    automatic update), checks the version inside the package is the requested one and newer
    than the running one, and runs the existing installer (`install-clinic.sh`, the copy kept in
    /usr/local/lib/ortho-clinic-installer, with SKIP_PACKAGES=yes) on it: backup, switch, health
    check, automatic rollback;
  - the updater writes `installing`, then `installed`, `rolled_back` or `failed` to
    `/srv/ortho-clinic/shared/update-status/result.json`; the agent (the new version after an
    install, the old one after a rollback) reports each status to Core once;
  - an order already handed over is not taken twice after a restart; an ordered version that
    already runs is reported `installed`.
- **Why the web app never installs:** it faces the internet and cannot change its own code. If
  it could unpack and start a package, one bug would become code with the rights to replace
  the clinic. The bridge is files only: no sudoers rule, no socket, no command. The request
  folder's parent belongs to root, so the app cannot swap it for a link; the status folder is
  root's, so the app cannot forge a result for the updater; everything the updater reads from
  the request folder is checked as if a stranger wrote it.
- **Permissions:** `shared/updates` (orthoclinic, 700, the agent's downloads),
  `shared/update-request` (root:orthoclinic, 770), `shared/update-status` (root:orthoclinic, 750,
  file 640). The clinic's service may write only `storage`, `updates` and `update-request`.
- The installer stores the first install's domain, e-mail, Hestia user and port in
  /etc/ortho-clinic/install.env (root only) so that the updater can run it unattended.

## Consequences
- After this release, every server needs one manual run of the new installer before Core can
  update it: that run installs the path unit, the folders and the installer copy. Until then the
  heartbeat says `updater: off` and an ordered update fails at once with `no_updater`.
- Changes to the installer itself, the systemd units or the backup scripts reach a server only
  with a manual installer run: the updater runs the installer copy already on the server, never
  one from a package (root never runs a script it has not been given by hand).
- Panel upload of releases does not exist in the clinic; the manual installer stays the fallback.
- The kit's `heartbeatChecks` names dependencies `depends.<name>`, which Core's API refuses; the
  clinic builds its own names. Reported to the kit's owners to align.
