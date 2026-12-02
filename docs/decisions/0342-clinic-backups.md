# 0342 Clinic backups: encrypted snapshots, destinations, schedule, retention

- Date: 2026-11-15 (owner's ask: «سیستم پشتیبان‌گیری منعطف — مرکزی توسط ارتو کور و توسط کاربران مطب، قابل حمل و
  خوانا برای نرم‌افزارهای دیگر، داده و تصویر، چند محل نگهداری»; «فازبندی کن و با ایجنت‌های مختلف بساز», owner's go
  2026-11-15). Phase 2 of that plan; phase 3 is Core's central side, phase 5 filtered backups and restore checks.
- Status: accepted.

## Why
Until now a clinic had two things: the server-wide nightly `mysqldump` (decisions/0028), which needs the server's
APP_KEY and holds every clinic together, and the owner's one-off decrypted ZIP (decisions/0015). Neither leaves the
server on its own, neither is per clinic, and a clinic cannot choose where its copies live.

## Decision
1. **Format** (docs/backup-format.md, versioned `ortho-clinic-backup` 1). A snapshot is: a clear `header.json`
   (format, time, key id, the manifest's hash, the recovery copy), an encrypted manifest, an encrypted data part (a
   ZIP of `data/<table>.json` and `.csv`, `sql/clinic.sql`, `files.csv`) and the clinic's files as encrypted objects,
   each stored once by content (`objects/<id>.ocb`). The plain layout (what `backup:decrypt` and «دانلود بکاپ» give)
   is manifest.json, data/, sql/, files.csv and `files/<file number>/<document>.<ext>` in the files' own formats.
   JSON and CSV have sealed fields opened and `*_hash` left out; the SQL keeps rows exactly as stored (for an exact
   restore into this app with the same APP_KEY). CSV is UTF-8 with a BOM so Excel reads Persian.
2. **One reader of the clinic's data.** domain/clinic/clinicData.ts reads every `clinic_id` table, the clinic's row,
   staff and every stored file (documents and the other path columns, guarded by a test); the export (decisions/0015)
   and the backups both use it. The export now writes the same portable layout, and is «دانلود بکاپ».
3. **Encryption.** AES-256-GCM per part and per object, in a small container (`OCB1`, key id, IV, ciphertext, tag).
   Each clinic has one random 256-bit key, made on first need, kept sealed with APP_KEY (the nightly run needs it; this
   server already holds the clinic's live data in clear, so this adds no exposure), and shown to an owner once as
   text (`OCB-XXXX-…`, base32). A file object's name is HMAC-SHA256(key, plain SHA-256), so the same file is stored
   once yet the destination cannot be tested for a known picture. A random key, not a passphrase with scrypt: a
   manager's passphrase is weak, and the server would have to keep it anyway to run at night.
4. **Recovery copy («نسخهٔ بازیابی»)**: when on, each snapshot's header carries the key sealed with APP_KEY, so the
   Ortho team (which keeps the server's APP_KEY) can open a clinic's backups after the clinic lost its key, even with
   the server's database gone. `backup:decrypt` without a key uses it.
5. **Destinations** (`backup_destinations`, fields sealed): `core` (Ortho Core's metered storage in the clinic's
   account, labels `backup/clinic-<id>/…`, parts of ≤24 MB under Core's 25 MB limit), `s3` (one generic
   S3-compatible kind: Arvan and other Iranian clouds), `sftp`, `folder`. The adapters implement
   destinations/types.ts; s3/sftp/folder are built on their own branch. Every key is under `clinic-<id>/`.
   BACKUP_CENTRAL (default on) also sends every clinic with a connected wallet to Core.
6. **Runs** (`backup_runs`): manual («بکاپ بگیر»), nightly (worker, the clinic's hour or BACKUP_HOUR, one run on the
   server at a time, a failed run retried an hour later up to three a day) or `core`. Incremental through the index
   (`backup_objects`, `backup_stored_files`): an object a destination has is not sent again and a stored file once
   hashed is not read again; the data part is whole every time. Each destination's result is kept; a run is `ok`,
   `partial` or `failed`. After writing, the manifest is read back and its hash checked; `verifyLatest` opens the
   newest snapshot and a sample of files (phase 5's weekly restore test).
7. **Retention**: grandfather-father-son per destination, the newest of each of the last 7 days, 4 Iranian weeks and
   12 Jalali months that have a snapshot (BACKUP_KEEP_*, or the clinic's numbers); an object is deleted when no kept
   snapshot falls inside its [first, last] reference times.
8. **Alerts and health**: `backup.failed` to the clinic's owners once per failure streak; the heartbeat's `backup`
   check (bad when a clinic with backups on has no good run in 36 hours or its last run was not good) and metrics
   `backup_clinics`, `backup_failing_clinics`, `backup_oldest_ok_hours`, `backup_bytes_last_24h` (counts only).
9. **Core settings**: BACKUP_ENABLED, BACKUP_HOUR, BACKUP_KEEP_DAILY/WEEKLY/MONTHLY, BACKUP_CENTRAL (coreSettings.ts).
10. **Page** Settings → «پشتیبان‌گیری» (`settings.manage`); showing the key and «دانلود بکاپ» stay with owners.
    `ortho-clinic-cli backup:decrypt` and the standalone scripts/backup-decrypt.mjs (Node only) give the plain layout.

## To review (decided by the development team under the owner's go 2026-11-15)
- The recovery copy is **on** by default: clinics lose keys more often than they need to keep the Ortho team out, and
  the team already runs the server that holds the live data.
- Central backups go to Core's metered storage, paid from the clinic's wallet at the price Core's owners set.
- Failure alerts go to owners only; the hour retry (three a day) and the 36-hour health limit.
- Partial runs (some destinations failed) count as failures for alerts and health.
- There is no key rotation yet: a new key would start a new chain of snapshots; old ones keep the old key.
- Full restore of a clinic stays a server command (phase 5), never a button.

## Limits
- The data part is built in memory: fine for a clinic's rows (tens of MB); very large clinics may need streaming.
- Core's listing returns at most 1000 labels; the clinic's own index is the source of truth for objects.
