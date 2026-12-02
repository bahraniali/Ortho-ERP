# 0370 Windows installer: one NSIS setup for the clinic server and the client PCs

- Date: 2026-11-07
- Status: accepted. The two roles, the bundled MariaDB and Node, WinSW, the firewall rule and Edge app mode are
  the owner's decisions of 2026-11-07 (decisions/0357, docs/desktop/contract.md §13); everything below marked
  *development team* was decided by the development team under the owner's go 2026-11-07; to review.

## Context
The desktop edition must install on a Windows 10/11 PC with no database setup by the user, on one PC as the
clinic server and on the others as clients. Releases are built on Linux (no Windows, no CI), so the installer
must be made there too, from the same app build as the cloud release.

## Decision
- **One setup file, built on Linux.** `scripts/build-windows.sh` makes `release/windows/OrthoClinicSetup-<v>.exe`
  with `makensis` (NSIS 3, 64-bit Unicode target, Persian MUI2 pages, solid LZMA) and the update package
  `ortho-clinic-win-<v>.zip` (root `app\` + `release-requires.json`, contract §13.3; Ortho Core signs it).
  Upstream pieces are pinned by version **and SHA-256** in the script: Node 22.23.4 win-x64 (nodejs.org),
  MariaDB 11.4.13 winx64 (archive.mariadb.org), WinSW 2.11.0 `WinSW.NET461.exe` (api.nuget.org; its SHA-256 taken
  from the package once, 2026-11-07, nuget publishes only a SHA-512). A changed file stops the build.
- **Windows libraries from Linux.** The server's production libraries are installed with
  `npm install --omit=dev --os=win32 --cpu=x64`, which picks `@img/sharp-win32-x64`; the build fails when it is
  missing or when any Linux/macOS `.node` slipped in. `check-ocr.mjs` cannot run a Windows sharp on Linux, so the
  build checks that sharp's native file and tesseract's wasm files are present instead (*development team*).
- **Smaller bundle** (*development team*): only `node.exe` from Node's zip (the server needs no npm); from MariaDB's
  zip no debug symbols, headers, link libraries, Java connectors, RocksDB tools or the duplicate `mariabackup.exe`.
  285 MB installed, 49 MB setup file for 0.11.2.
- **The work is in PowerShell, the UI in NSIS.** NSIS copies files and asks the questions; `install-server.ps1`,
  `install-client.ps1`, `trust-server.ps1` and `uninstall.ps1` (with `common.ps1`) in `deploy/windows/` do the
  rest, so each step is readable and runs again safely. They are ASCII only: Windows PowerShell 5.1 reads a
  file without a BOM as ANSI (a test guards it).
- **Server role**, in order: data folder `%ProgramData%\OrthoClinic` with an ACL for SYSTEM and Administrators
  only (by SID, since a Persian Windows names the groups in Persian), the folder and `config\` owned by
  Administrators (update.ps1 trusts a key file only when its owner is SYSTEM, Administrators or TrustedInstaller,
  decisions/0368), and windows-runtime's `updates\`, `update-request\`, `update-status\` made; `.env` with the contract's keys, secrets
  made only when absent (APP_KEY must never change), paths and fixed settings rewritten every run, unknown lines
  kept; `mariadb-install-db` once with a random root password, `my.ini` rewritten every run (loopback, port
  3307, utf8mb4, 512 MB buffer pool for the 8 GB PC); service `OrthoClinicDB`; `mariadb-upgrade`; database and
  user `clinic`@127.0.0.1/localhost, password set again from `.env` each run; `cli migrate`; `cli lan:cert` and
  the CA trusted on the server PC itself; firewall TCP 8100 and UDP 5353 on the private profile only; service
  `OrthoClinicServer` (depends on the database); wait for `/up`; the scheduled task `OrthoClinicUpdate` when
  windows-runtime's `update.ps1` is in the build, registered from a task XML (`schtasks /XML`: Windows
  PowerShell 5.1 splits a quoted `/TR` value at its spaces) with `-InstallDir` (update.ps1 defaults to
  `%ProgramFiles%`), one run at a time and on battery too; `launcher.ini`. The finish page shows the URL and the install
  key the web installer asks for.
- **Two keys beyond the contract's `.env` list** (*development team*): `HOST=0.0.0.0` and `STORAGE_DIR=<DATA_DIR>\storage`,
  the contract's own desktop defaults, written only when absent. Without them a build lacking edition or
  windows-runtime would listen on loopback only and keep patients' files in `app\server\storage`, which every
  setup run and update replaces. An `.env` line with an empty value (`APP_KEY=`) is filled like a missing one, and a
  quoted value is read without its quotes as Node reads it, so the database never gets a password `.env` lacks.
- **Services run as LocalSystem** (*development team*): WinSW's virtual-account support needs testing on Windows we
  do not have, and update.ps1 runs as SYSTEM anyway; the data folder's ACL keeps users out. To review once the
  shell stream can test on Windows.
- **Database service stops by Ctrl+C** with 120 s to finish (WinSW's default way), so no password sits in the
  service XML (*development team*). Secrets reach MariaDB's tools through `MYSQL_PWD`, except
  `mariadb-install-db --password` once at the first install, which has no other way.
- **Upgrades through the setup file:** the same role, no questions; the installed app takes a backup
  (`desktop-backup:now --reason update`, a warning when it cannot), both services stop, `app`, `node` and `mariadb` are
  replaced whole, then the server steps run again. No rollback here: Core's updates (update.ps1) have it, and the
  database and files are never touched by the setup file.
- **Client role:** the address and at least the first 16 hex of the CA fingerprint, checked on the page before
  anything is installed (unreachable / mismatch / bad input each have their Persian message); then the CA is
  imported into LocalMachine\Root as "Ortho Clinic LAN CA" and `launcher.ini` written. An explicit `http://`
  address is accepted without a certificate, for a build without windows-runtime's LAN TLS (*development team*).
- **Launcher, the shell's hook:** shortcuts point at `OrthoClinic.exe` (a silent NSIS launcher): it runs
  `shell\OrthoClinic.Desktop.exe` when present, else Edge `--app=<url>` (Edge from App Paths in either registry view, else its fixed folder), else the default
  browser. The shell's installer only has to drop its exe into `shell\`. It is started through explorer.exe from
  the finish page so it does not inherit the installer's administrator rights.
- **Uninstall** removes the services, firewall rules, task, the trusted CA and the install folder, and keeps
  `%ProgramData%\OrthoClinic`; installing again picks the clinic up with the same APP_KEY and database.
- **Silent install:** `/S /ROLE=server|client /SERVER=<address> /FP=<hex>`.
- No migration, no server code: everything is in deploy/windows, scripts/build-windows.sh and the docs.

## Consequences
- Not yet run on Windows (none in the build container). On Linux: makensis builds both scripts, 7-Zip lists the
  expected layout, the PowerShell scripts parse with PowerShell 7.4 (nuget's tool package on .NET 8), and
  trust-server.ps1 and the .env helpers were run against a local HTTPS server and a test CA. The first Windows run
  must check the WinSW service start/stop, `mariadb-install-db`, the firewall rule and Edge app mode.
- `cli lan:cert` (windows-runtime), `desktop-backup:now` (windows-backup) and `update.ps1` (windows-runtime) are used when
  present; without them the server answers over http, the pre-update backup is skipped with a warning and no
  update task is registered.
- No program icon yet (NSIS's default); the WinUI shell brings the product icon.
- Importing the clinic's own CA into the machine root store trusts anything that CA signs; its key stays in the
  data folder (SYSTEM and Administrators only). Name constraints on the CA (windows-runtime) would narrow it.
- The client compares only a prefix of the CA fingerprint: at least 16 hex since the integration (2026-11-07,
  the same short code as the shell, decisions/0371; «سرور مطب» shows it grouped). 8 hex (32 bits) could be
  matched by a forged root certificate in minutes by someone on the clinic's network who has read the real one
  (`/api/desktop/v1/ca.crt` has no auth); the script takes up to all 64, and the QR link carries the whole one.
- Nobody writes `config\core-updates-key.pem` on Windows yet (on Linux Core's root side writes its key file):
  until Ortho Core's updates key is shipped with the setup file or handed over another way, update.ps1 trusts
  only the pinned `release-keys.pem`, so packages signed by Core's updates key alone are refused.
- A user who could write `%ProgramData%` before the first install could have made `OrthoClinic\config\.env`
  in advance; the installer keeps an existing `.env`'s secrets. The ACL and owner are reset on every run, but
  secrets planted before then are not detected (to review with a first Windows run).
- The setup file is not code-signed: Windows SmartScreen warns on first run until the owner has a code-signing
  certificate.
