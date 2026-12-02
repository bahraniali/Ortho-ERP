# 0344 Backup destinations: an S3-compatible cloud, an SFTP server, a folder on the server

- Date: 2026-11-15 (owner's ask 2026-11-15: «پشتیبان‌گیری منعطف … چند محل ذخیره»; owner's go «فازبندی کن و با ایجنت‌های مختلف بساز»)
- Status: accepted; phase 2, part B of the backup plan (format, runs and Ortho Core's destination are part A).

## Why
A backup the clinic keeps only on the same server is lost with the server. The owner asked for several places to
keep backups. Clinics in Iran use Arvan Cloud's Object Storage or a similar Iranian S3-compatible cloud, a NAS in the
office, or a second disk mounted on the server.

## Decision
1. One interface for every destination, `BackupDestination` (server/src/domain/backup/destinations/types.ts):
   `put`, `get`, `has`, `list`, `remove`, `check`. Keys are '/'-separated relative names such as
   `clinic-12/objects/ab/abcd…`. lib/objectKeys.ts checks them the same way for every store: no empty, `.` or `..`
   segment, no leading '/', no backslash or control character. A bad key is refused, never repaired.
   `list(prefix)` returns full keys. `check()` writes and removes a small probe (`.ortho-probe-<random>`) and
   throws an Error with a Persian message the manager can act on.
2. **S3-compatible** (destinations/s3.ts): AWS Signature Version 4 is written here over Node's fetch, with no AWS
   SDK. Signing is about a hundred lines, while the SDK brings a large dependency tree into every release. The
   signer passes AWS's published examples: the SigV4 test suite's «get-vanilla» and the S3 documentation's
   GET Object and ListObjects examples (test/backupS3.test.ts).
   - Every request signs its payload's SHA-256, so the store refuses a body that changed on the way.
   - Addressing is virtual-host style by default (`bucket.endpoint`). `pathStyle: true` gives `endpoint/bucket`,
     which MinIO and IP endpoints need.
   - Objects sit under the optional `prefix`. Listing uses ListObjectsV2 and follows continuation tokens.
   - Each request has a 120-second timeout. A request that fails on the network or with a 5xx is tried twice
     more, after 0.4 s and 1.5 s, and each attempt is signed with a fresh date.
3. **SFTP** (destinations/sftp.ts) uses `ssh2` 1.17.0, pinned exactly, with `@types/ssh2` as a dev dependency. It is
   MIT, pure JavaScript (its native `cpu-features` is optional, and releases install with `--ignore-scripts`, so
   none is built), and the SSH library most Node tools build on. Its two runtime dependencies are small (asn1,
   bcrypt-pbkdf). Writing SSH by hand was not an option.
   - Folders are created as needed with mode 0700. A write goes to `<key>.part-<random>` with mode 0600, then is
     renamed into place. The rename uses OpenSSH's posix-rename when the server has it. On plain SFTP v3, which
     refuses to rename onto an existing file, the old file is removed first; objects have content-derived names, so
     an overwrite only repeats the same bytes.
   - One connection is shared while objects move. It is closed after 15 s idle, and no-delay is set on it (Nagle's
     algorithm made each object take about 450 ms on loopback; with no-delay it takes about 1 ms).
   - Sign-in is by password or by a private key in OpenSSH or PEM form. A key protected by a passphrase is not
     supported.
   - Tested against ssh2's own Server in the test (test/fakeSftp.ts), on port 0 with a host key generated for each
     run.
4. **Folder** (destinations/folder.ts):
   - The path must be absolute and must already exist. A disk that is not mounted fails with «آیا دیسک یا NAS متصل
     است؟» and the system disk is not filled.
   - The path is refused when it is inside the app's folder, inside STORAGE_DIR, or inside the install base that
     holds both (/srv/ortho-clinic). Updates delete old release folders, and STORAGE_DIR is what the backup is
     meant to protect.
   - Writes use `.part-<random>` and then a rename. Files are 0600 and folders 0700, because a backup holds every
     patient's data.
   - Listings of both file-tree stores leave out unfinished `.part-` files.
5. Secrets: no adapter logs anything. Error messages are Persian and never contain a password, a private key, the S3
   secret key or a signature. The tests check this for a wrong S3 secret and a wrong SFTP password.

## To review
Decided by the development team under the owner's go 2026-11-15; to review:
- SFTP does not check the server's host key yet. The fixed `DestinationConfig` has no field for one, so a
  man-in-the-middle on the network path could receive the backups, which are encrypted by the backup format, and,
  with password sign-in, the password. Recommendation: prefer a private key, and add an optional
  `hostKeySha256` to the SFTP settings in a later phase, with the fingerprint shown to the manager on the first
  `check()`. Done in decisions/0346: an optional pinned fingerprint, else trust on first use.
- Virtual-host style is the default for S3. Arvan and AWS support it. MinIO needs «path-style» switched on in the
  form.
- Retries and timeouts (two retries, 120 s) are fixed constants, not settings.
