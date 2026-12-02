# 0369 Backups of the desktop edition

- Date: 2026-11-07
- Status: accepted. Owner's decision 2026-11-07 (nightly mysqldump and the storage to a second disk or a USB
  folder, with retention and an in-app warning when one is missed; the mirror is the second backup). The details
  below were decided by the development team under the owner's go 2026-11-07; to review.
- Contract: docs/desktop/contract.md §13.4 (stream windows-backup, migration 0316_backups).

## Context
A desktop clinic keeps its only copy of the data on one PC in the clinic (decisions/0357). The cloud servers back
up with `deploy/ortho-clinic-backup.sh` (root, systemd timer); a Windows PC has neither, and its owner is not an
operator: the backup must run by itself, go to a disk other than the one that fails, and say loudly when it did
not run.

## Decision
- **What and where.** `server/src/domain/backup/desktop/backup.ts` dumps the whole database with the bundled MariaDB's
  `mysqldump` (`--single-transaction --skip-triggers --no-tablespaces --routines`, gzipped; sync triggers are made
  again at start) into `<folder>\OrthoClinic\db\ortho-clinic-<YYYYMMDD-HHmm>.sql.gz` (Tehran time) and copies
  STORAGE_DIR's new files into `<folder>\OrthoClinic\storage`. The folder is the owner's choice on «پشتیبان‌گیری»
  (`settings.desktop_backup`); it must be absolute, writable (a probe file is written), outside STORAGE_DIR and not a
  folder whose `OrthoClinic` subfolder holds STORAGE_DIR (`C:\ProgramData` would put the dumps into MariaDB's
  datadir and "copy" the files onto themselves). The page
  warns when it is on the same drive as the clinic's data. APP_KEY is not in the backup: it stays in
  `config\.env`, which the operator guide says to keep a copy of elsewhere.
- **When.** The worker's `runDueBackup()` runs after the heartbeat and the tick starts it without waiting
  (`{ background: true }`): a dump takes minutes, longer than the five quiet minutes after which /health reads
  the worker as stopped, and must not delay the next ticks' reminders and notices. A run is due when no run succeeded since the latest nightly time (`hour`, default 2, Tehran),
  so a PC that was off at night backs up when it starts, and no attempt was made in the last hour, so an
  unplugged USB disk is not retried (and logged as failed) every minute.
- **Whole files only.** The dump is written as `<dump>.<run id>.part` and renamed when mysqldump succeeded;
  copied files as `.part` then renamed. A name that looks like a dump is therefore a whole dump.
- **Retention.** Dumps (and leftover `.part` files) older than `keep_days` (default 14) are deleted, except the
  newest dump, however old. Nothing in the folder that is not named like a dump is touched (a USB disk may hold
  other files). The storage copy is never pruned: files are immutable and sealed, and deleting one would lose it.
- **State and warning.** `backupStatus()` → `off` (cloud), `unset` (no folder), `failed` (latest finished run
  failed), `late` (latest success, or the choice of the folder when none succeeded yet, older than 36 h), else
  `ok`. The dashboard shows «پشتیبان‌گیری بیش از ۳۶ ساعت است انجام نشده است» with the reason to holders of
  `settings.manage` for `late`, `failed` and `unset`; the shell reads the same state from the status endpoint.
- **Restore.** `cli desktop-backup:restore <dump> [--dry-run] [--yes]`: the dry run reads the whole dump (gzip intact,
  mysqldump's closing line present, tables, the newest migration in `app_migrations`) and the target; the restore
  refuses an incomplete dump, then streams `DROP` of every current table and view followed by the dump to the
  `mysql` client, so the database matches the dump exactly (tables from a newer migration are gone too). Without
  `--yes` it asks for the database's name. It runs as root when `DB_ROOT_PASSWORD` is in .env, else as the app's
  user. Audit `backup.restored`.
- **Passwords** reach mysqldump and mysql only through `MYSQL_PWD` in the child's environment: never the command
  line (other users can list it) and never a file on disk.
- **CLI for the updater.** `desktop-backup:now --reason update` exits 1 when the run failed and prints the dump's path
  on its last line, which `update.ps1` restores on a rollback (contract §13.3). Without a chosen folder the
  updater's run dumps the database only into `<DATA_DIR>\update-backup` (`updateFallbackFolder()`), so a clinic
  that never chose a folder still gets updates with a rollback; the files are not copied (an update never
  changes them) and the page still says no folder is chosen (integration, 2026-11-07).
- **Tables without clinic_id.** `desktop_backup_config` (one row) and `desktop_backup_runs` describe the server, not a clinic: a
  backup holds every clinic on it. They are excluded from sync (contract §5): the mirror keeps its own backups.

## Consequences
- One run at a time per process; the CLI and the server's worker could start one each at the same minute. Their
  `.part` names differ by run id, so neither corrupts the other's dump; the later rename wins.
- A row left `running` by a killed process is closed as `failed` (`interrupted`) by the next run after 6 hours.
- On a desktop server holding more than one clinic, any clinic's `settings.manage` holder sets the server's
  backup folder. The desktop is meant for one clinic; to review if that changes.
- Restoring the sealed files after a lost disk is a copy of `OrthoClinic\storage` back to STORAGE_DIR, described
  in docs/operations/desktop-backup.md; there is no command for it.
