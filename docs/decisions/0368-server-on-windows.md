# 0368 The server on Windows: data folder, LAN HTTPS, mDNS and the Windows updater

- Date: 2026-11-07
- Status: accepted. The product shape is the owner's (decisions/0357, 2026-11-07); the details below were decided
  by the development team under the owner's go 2026-11-07; to review.
- Stream: windows-runtime (docs/desktop/contract.md §1, §3, §13.1–§13.3).

## Context
The desktop edition runs the same Node server as a Windows service on an in-clinic PC, reached by the clinic's
other PCs over the LAN. The server had Linux assumptions: key files in `/etc`, storage beside the app (on Linux
`/srv/ortho-clinic/shared`), plain HTTP behind Nginx, SIGTERM to stop, and a root bash updater fed by a systemd
path unit. An audit of `server/src` (paths, file modes, `/etc` and `/srv`, signals, shell calls, sharp and
tesseract) found only those: no code runs a shell or a binary, stored paths are joined with `path`, file modes
are ignored on Windows (the data folder's ACL protects it instead), `fs.statfs` works on Windows, and the OCR
model path is resolved through `createRequire` (kit, unchanged).

## Decision
- **Folders.** `EDITION=desktop` defaults `DATA_DIR` to `%ProgramData%\OrthoClinic` and puts `STORAGE_DIR`,
  `TLS_DIR`, the key files (`config\release-keys.pem`, `config\core-updates-key.pem`) and, by their existing rule,
  the updater's folders under it (config.ts, one marked block). The cloud edition's defaults are unchanged.
- **LAN HTTPS** (`server/src/domain/system/lan.ts`). The server makes a private CA once (RSA 2048, 10 years) and
  from it a server certificate (825 days; SAN localhost, 127.0.0.1, the computer name, `<name>.local`, every
  current IPv4), reissued when an address is missing or 30 days before its end. main.ts checks every 5 minutes
  and swaps the certificate in place (`setSecureContext`), so a new address from the router needs no restart.
  The pin is the CA's SHA-256 (contract §13.2). Keys from Node's crypto; certificates made with **node-forge
  1.4.0** (pure JavaScript, no dependencies; pinned to a release from March 2026 rather than the newest). Why not
  OpenSSL: Windows has none. A computer name that is not a valid DNS label (e.g. non-ASCII) is left out of the
  SAN; clients then use the address. The CA certificate is public at `GET /api/desktop/v1/ca.crt`.
- **mDNS** (`server/src/domain/system/mdns.ts`): `_ortho-clinic._tcp` through **bonjour-service 1.4.4**
  (pure JavaScript), instance name = the first clinic's name cut to 63 bytes on a whole letter (else the
  computer name), TXT `v id fp ver mode`, IPv4 only. A network without multicast logs a warning; start-up never
  waits on it. The announcement is a convenience, not trust: the shell checks the pinned CA.
- **«سرور مطب»** (`settings.server`, `permission('settings.manage')`, then 404 outside the desktop): addresses,
  the fingerprint's first 16 characters large, grouped like the shell's short code (what trust-server.ps1 asks for), the full grouped fingerprint, the
  connect link's QR and a link to download the CA for browsers. The permission check runs before the desktop
  check so the route-permission test sees 403 for roles without it.
- **CLI** `lan:cert` makes or renews the certificates and prints the fingerprint and the path.
- **Stopping on Windows.** There is no SIGTERM: WinSW stops a service with Ctrl+C (SIGINT, already handled);
  main.ts and `cli worker` also take SIGBREAK. The WinSW XML (installer stream) should keep the default Ctrl+C stop
  with a `stoptimeout` of about 30 s.
- **Updates.** The agent is unchanged except the package's name in the request folder on the desktop: `<id>.zip`
  (+ `.zip.sig`, `request`), contract §13.3. `deploy/windows/update.ps1` (scheduled task `OrthoClinicUpdate`,
  SYSTEM, every minute, no second instance) takes the request into `<INSTDIR>\update-work` (writable only by
  SYSTEM and Administrators), checks the signature again with the installed `scripts\verify-release.mjs`
  (dependency-free, Ed25519, `deploy/windows/verify-release.mjs`) against the key files that **only SYSTEM,
  Administrators and TrustedInstaller can write** (owner and every allow-ACE with a write right checked on the file
  and its folder: the Windows form of the Linux updater's "root's alone", decisions/0041), refuses an archive
  with anything but `app/…` and `release-requires.json` or a path leaving the folder, and requires the version
  inside to be the requested one and newer than the running one. Then it stops the server, runs `cli desktop-backup:now
  --reason update`, renames `app` to `app.prev`, moves the new `app` in, starts the service and waits up to
  120 s for `/health` 200 (curl.exe with `-k` on 127.0.0.1 only: nothing is sent, the status code is all it
  reads). On failure it stops it, puts this run's `app.prev` back, restores the dump with `cli desktop-backup:restore
  <dump> --yes` and starts it. Each step goes to `update-status\result.json` with a fixed code.
- **Deviation from the contract's order (§13.3):** the contract says backup, then stop. The script **stops first,
  then backs up**, so no visit or payment written between the dump and the stop can be lost by a rollback. The
  server is down a little longer (the dump's time); a failed backup starts it again and reports `backup_failed`.

## Consequences
- Pinning the CA means a lost or broken `ca.key` makes every client re-pin (the only reason a new CA is made).
- The installer stream must: make `<DATA_DIR>\config` writable only by SYSTEM and Administrators (else the key
  files are not trusted and every update fails with `no_trusted_key`), copy `deploy/windows/verify-release.mjs`
  into `<INSTDIR>\scripts\` beside the .ps1 files, create `update-request\` and `update-status\` (the agent reports
  `no_updater` without them), register the scheduled task, and build the server's `node_modules` for win32-x64
  (sharp's `@img/sharp-win32-x64`; tesseract.js is pure JavaScript and WebAssembly).
- The request folder is the one place the server's service account can write that SYSTEM then reads: update.ps1
  refuses a request folder that is a junction and empties it without following links (Windows PowerShell 5.1's
  `Remove-Item -Recurse` deletes what a junction points at). The installer must give the service account write
  rights on `update-request\` only, never DELETE or DeleteChild on `<DATA_DIR>` itself (so it cannot swap the
  folder for a junction), and keep `update-status\` (result.json and the updater's `update.log`) writable by
  SYSTEM and Administrators alone (review 2026-11-07).
- windows-backup's `desktop-backup:now` must print the dump's full path (`…\.sql.gz`); update.ps1 takes the last one printed.
- `server/src/http/desktopApi.ts` and `server/src/domain/edition/edition.ts` are the contract's stubs on this
  branch; edition's files replace them at merge, keeping the line `r.get('/ca.crt', caCertificate)` in
  desktopApi.ts. The settings menu reads `deployment.edition` from edition's shared prop.
- update.ps1 was not run here (no PowerShell or Windows in the build container): its signature checker,
  the agent's hand-off and the script's step order are tested on Linux (windowsUpdate.test.ts); a run on Windows
  10/11 belongs to the installer's acceptance test.
- Two dependencies added to the server (node-forge, bonjour-service with multicast-dns); package-lock.json
  changes accordingly.
