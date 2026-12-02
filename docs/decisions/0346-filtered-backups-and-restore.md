# 0346 Filtered backups, the weekly restore test, the restore command and the SFTP host key

- Date: 2026-11-15 (owner's ask 2026-11-15: «پشتیبان‌گیری منعطف … پشتیبان موردی (فقط بیماران، فقط بعضی نوبت‌ها)»;
  owner's go «فازبندی کن و با ایجنت‌های مختلف بساز»). Phase 5 of the plan in decisions/0341.
- Status: accepted.

## Why
Phase 2 (decisions/0342) backs up the whole clinic every night. The owner also asked for backups of only part of the
data, chosen with the lists' own filters. A backup nobody ever opened is a hope, not a backup, so the newest one must be
read back regularly; and the restore itself, left for this phase, needs a safe, tested path. decisions/0344 left SFTP
without a host key check.

## Decision
1. **Filtered backups («بکاپ موردی»)**, domain/backup/filtered.ts. The manager chooses lists (بیماران، نوبت‌ها،
   پرداخت‌ها، متقاضیان، درمان‌ها), each with its dataset's filters (decisions/0341; the same queries as the list and its
   Excel export: `appointmentsMatching`, `paymentsMatching` were split out of the datasets for that), and «عکس‌ها و
   مدارک» on or off. The choice becomes a SnapshotScope (`narrow` over every table at once, `files`):
   the chosen rows, everything that belongs to them (references pointing at them, transitively: a patient's whole file),
   and everything they point at as bare rows (an appointment's patient, type and doctor). References are declared
   foreign keys plus an explicit list of unambiguous column names; docs/backup-format.md lists the rules and the tables
   each choice reaches. The snapshot is self-consistent (tested): no kept row points at a left-out row of the clinic.
2. A filtered snapshot is `kind: filtered` in header, manifest and history (with the choice in Persian), kept 30 days
   (prune.ts), never counted for the heartbeat's good-run check, never picked by the restore test, and refused by the
   restore command. The page says plainly that a full restore needs a full backup.
3. **Saved filters** (`backup_filters`, migration 0302, clinic_id): a name, the choice and `none | daily | weekly`. The
   worker starts a due one at the clinic's backup hour, after that day's full backup was tried (savedFilters.ts).
   Runs record `filter_id`. The readable ZIP is the existing «دانلود بکاپ» route with `?filter=` or `?choice=`
   (owners only, audited `clinic.exported` with the kind and the choice).
4. **Weekly restore test** (restoreTest.ts): once per 7 days per clinic, from three hours after its backup hour for
   three hours, verifyLatest on the newest *full* snapshot at every place, every file when the clinic has at most 500,
   else 200 at random. Kept on backup_settings (`restore_test_at`, `restore_test_ok`, `restore_test_results`), shown as
   «آخرین آزمایش بازگردانی», runnable now with «آزمایش بازگردانی». A failure tells owners once per streak
   (`backup.test_failed`) and makes the heartbeat's `backup` check bad until a test passes.
5. **Full restore** is a server command only: `ortho-clinic-cli backup:restore <folder | dest:<ref>> --clinic <id>
   (--into-database <name> | --replace --confirm)` (restore.ts). The safe way loads the snapshot into a scratch
   database (migrated to this version) and compares every table and file. `--replace --confirm` takes a fresh full
   backup first, then replaces the clinic's rows in one transaction and commits only if every table matches the
   snapshot; the audit trail is kept, lost files are put back. sql/clinic.sql is checked statement by statement (only the
   three SET lines and literal `INSERT INTO` the clinic's tables) before anything runs. A new clinic id was not chosen:
   ids are global and referenced from hundreds of columns (some polymorphic), so renumbering cannot be made exact; the
   scratch database gives the same proof without touching live data.
6. **SFTP host key** (the open point of decisions/0344): optional `hostKeySha256` on the SFTP destination (as
   `ssh-keygen -lf` prints it, with or without `SHA256:`). Set: ssh2's hostVerifier must match, checked before
   authentication so a wrong server never receives the password. Unset: the key seen at the first successful sign-in
   (a check or a run) is pinned (trust on first use, audited `backup.host_key_pinned`) and shown on the page.

## To review
Decided by the development team under the owner's go 2026-11-15; to review:
- «بیماران» means each chosen patient's whole file; the other lists keep their own rows, what belongs to them and the
  bare rows they point at.
- Filtered snapshots are kept 30 days whatever the retention numbers.
- The restore test's schedule (weekly, three hours after the backup hour), its sample (all up to 500 files, else 200),
  and alerts to owners only.
- Restore into a scratch database rather than under a new clinic id; `--replace` keeps the audit trail and the
  backup system's own tables.
- Trust on first use for SFTP when no fingerprint is given; editing the field to empty starts trust on first use again.
