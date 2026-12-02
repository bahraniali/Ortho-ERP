# 0358 Edition and clinic mode: the one place the code asks what kind of server this is

- Date: 2026-11-07
- Status: accepted. The modes are the owner's (decisions/0357, 2026-11-07); the details below are decided by the
  development team under the owner's go 2026-11-07; to review.

## Context
The desktop edition (decisions/0357) runs the same server in four situations: a clinic server alone, a clinic
server with a cloud mirror, that mirror, and today's multi-clinic cloud. Every later stream (sync, commands,
mirror guard, offline sign-in, backups, the Windows shell) needs to ask which one it is in, cheaply and the same
way everywhere, and the operator and the shell need to see it.

## Decision
- **Edition** from `EDITION` (`cloud` default, or `desktop`), read once at the top of config.ts; any other value
  stops the start, because a mistyped desktop would quietly listen on loopback and hide its pages. `HOST` defaults
  to `0.0.0.0` on a desktop (the clinic's other PCs reach it on the LAN), `127.0.0.1` in the cloud (behind Nginx).
- **Clinic mode** in table `deployment` (one row, migration 0308): desktop → `standalone` | `primary`, cloud →
  `cloud` | `mirror`; a new database starts as `standalone` or `cloud`. `loadDeployment()` reads it after the
  migrations, in main.ts and in `cli worker` (the worker's steps depend on the mode, so the worker process needs it
  too; not pinned in the contract, added there), and `startDeploymentRefresh()` re-reads it every 15 s so the two
  processes agree after a change. A stored mode of the other edition stops the start rather than mixing a
  mirror's rules with a writer's.
- **The questions** live in `server/src/domain/edition/edition.ts`: `edition`, `isDesktop`, `clinicMode`,
  `isPrimary`, `isMirror`, `isWriter` (everything but a mirror), `syncsData` (primary or mirror). All are
  synchronous, answered from memory: no query per request. `setClinicMode` refuses a mode the edition cannot have,
  audits `deployment.mode_changed`, and changes the memory only once its transaction commits.
- **Link and hosting** for the later streams: `sync_link` (one row; the shared secret sealed with APP_KEY, opened
  only by `syncSecret(linkId)` and only while the link is not off) and `clinic_hosting` (a cloud clinic on hold or
  moved; no row = here; `setClinicHosting` refuses an unknown column so a typo cannot drop a handover detail).
- **Patients' links on a primary** use the mirror's address: `loadDeployment()`, `setClinicMode()` and
  `saveSyncLink()` set `config.appUrl = publicUrl()`, so SMS and payment links built from it keep working outside
  the clinic; back to standalone restores APP_URL.
- **Status** (`server/src/domain/edition/status.ts`): `syncStatus()` reads the sync streams' tables with SQL and
  leaves a part null while its table does not exist (checked once per process) or the server does not sync, so
  this stream does not depend on the sync streams. `GET /api/desktop/v1/status` (before sessions, no sign-in,
  `no-store`) gives the shell states, counts and times only — never patient data, error text or secrets; 503 when
  the database does not answer. Sync state: `off` unless the link is snapshot, paused or live; `error` after five
  failures in a row; `behind` when the oldest pending change waits over two minutes and no push succeeded in that
  time; else `ok`. The worker's state and last beat come from health.ts (`workerBeat`).
- **Client:** every page gets `deployment: { edition, mode, readOnly, lagSeconds, held }`. On a desktop and on a
  cloud server without a signed-in clinic it costs no query; on the cloud one primary-key read of
  `clinic_hosting`; on a mirror the change status. «نسخهٔ ابری» (`settings.cloud`, `settings.manage`) shows the mode
  in Persian and the sync status; it is listed in «تنظیمات» → «داده» only on a desktop or a mirror. The item is in
  client/src/lib/settingsMenu.tsx, the list Settings/Index.tsx renders (the contract named Index.tsx; corrected
  there).
- **Stubs** (contract's rule): `domain/backup/desktop/backup.ts` (`backupStatus`: `off` in the cloud, `unset` on a desktop),
  `domain/system/connectivity.ts` (`lastCoreReachable` null), `domain/system/coreCache.ts`
  (`CORE_CACHE_VALID_DAYS`), `domain/system/lan.ts` (`lanCaFingerprint` null), each marked
  `// STUB(contract)` and replaced by its owner at merge.

## Consequences
- A server's mode changes only by pairing or deactivation; nothing changes it on its own.
- The `/settings/cloud` page answers 404 on a plain cloud server (only a desktop or a mirror has it), so the
  forms activate-cloud adds there can never reach a clinic of the multi-clinic cloud.
- On a primary `config.appUrl` is the mirror's https address, so every use of it follows: patients' links (the
  aim), but also the staff's payment return pages (wallet top-up, lab finance, app packages), which then land on
  the mirror, and the session and XSRF cookies' `secure` flag (right while the LAN is served over HTTPS, LAN_TLS
  on; a primary on plain http would lose its sign-ins). To review with mirror-mode and windows-runtime.
- Tests: server/test/edition.test.ts (19).
