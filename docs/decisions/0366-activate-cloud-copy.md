# 0366 Activating the cloud copy: pairing, the first full copy, deactivation

- Date: 2026-11-07
- Status: accepted. The flow (a button «فعال‌سازی نسخهٔ ابری», one upload, then continuous sync; the clinic server
  the only writer; the same APP_KEY on both sides; deactivation keeps local data) is the owner's (decisions/0357,
  2026-11-07). The details below are decided by the development team under the owner's go 2026-11-07; to review.

## Context
A desktop-only clinic (mode `standalone`) wants its data in the cloud too. The cloud copy is a separate instance of
the cloud app with its own database (contract §11.1). The two servers must agree on a shared secret for the signed
sync API, the mirror must hold the clinic's APP_KEY to open sealed fields and files, and the mirror must receive
everything the clinic already has before the change push (decisions/0362) and the file copy (decisions/0363) keep it
current.

## Decision
- **Making a mirror (cloud operator).** `deploy/mirror/new-mirror.sh <name> <domain> [port]` makes a database
  `ortho_clinic_m_<name>`, a folder `/srv/ortho-clinic-mirrors/<name>` (`config/.env`, `storage/`) and a service
  `ortho-clinic-mirror@<name>` (`Restart=always`) running the cloud app's installed release, then prints the code
  from `cli mirror:pair-code`. That command refuses the desktop edition and any database that already holds a clinic
  (a mirror is a copy of one clinic server, and nothing in it may be sealed with another key yet); it sets the mode
  `mirror` and stores the sha256 of a 12-character Crockford base32 code, valid 24 h, burned by 5 wrong tries or by
  one pairing. Running it again only issues a new code, so a pairing whose answer was lost can be redone.
  Normalising the code also reads O as 0 and I/L as 1 (Crockford), so a misread character still works.
- **Pairing (`POST /api/sync/v1/pair`, contract §11.1).** The clinic server sends the code, its server id, schema,
  version, clinic list and its APP_KEY in a box keyed by the code; the mirror answers a new link id and the secret
  in a box. A wrong code counts a failure; a right code with another schema answers `schema_mismatch` without
  burning it. Besides the contract's errors the route answers 404 `not_mirror` (the address is a cloud server that
  is not waiting to pair) and 422 `bad_box` (the APP_KEY box does not open although the code is right). The mirror
  writes `APP_KEY` into its ENV_FILE (temporary file + rename, the file's mode kept, 600 when new), **switches its
  own key in memory before sealing the secret** (otherwise the restarted process, holding the clinic's key, could
  not open its own secret), answers, and exits 0 so the service manager restarts it. Throttled 5 per 10 minutes per
  address.
- **Activation on the clinic server** (`activateCloud(url, code)`, domain/sync/activation.ts; route
  `settings.cloud.activate`). Only a desktop in `standalone`; the address must be https (http only to loopback, for
  tests and a local proxy). One activation at a time (a second one is refused while the first runs, so its failure
  cannot drop the first one's triggers). Order, so nothing is lost and a failure leaves the clinic as it was:
  `start_seq = currentSeq()` while no trigger exists (nothing can write `sync_log`, so no uncommitted change can sit
  below it), then the capture triggers, then the pairing call, then one transaction that saves the link
  (`snapshot`, sealed secret), resets the push checkpoint, empties `sync_file_queue` (files sent to an earlier mirror
  are not on this one), resets `sync_snapshot` with `start_seq`, sets the mode `primary` and audits
  `cloud.activated`. Any failure drops the triggers again. The contract listed save link → mode → triggers; the
  order here differs only so that every change after `start_seq` is certainly captured.
- **The first copy** (`runSnapshotStep()`, domain/sync/snapshot.ts, first step of the sync loop while the link is
  `snapshot`). `begin` (the mirror empties every captured table it has, in one transaction with foreign keys off),
  then every captured table in name order, each paged by its primary key (keyset, so a restart resumes with the next
  row; a table without one is paged by all its columns), at most `SYNC_BATCH_ROWS` rows and about 4 MB of JSON per
  call, rows encoded by the capture triggers' own `JSON_OBJECT` (capture.ts now exports `tableShapes`,
  `jsonObject`, `ident`; one encoding, no copy). Then `end` (the mirror's `applied_through = start_seq`, its link
  `live`), the clinic's `pushed_through = start_seq`, `enqueueAllFiles()`, phase `done`, link `live`. Every finishing
  step can repeat after a crash. A failed call keeps the same page for the next round and shows its Persian reason
  on «نسخهٔ ابری» (link `last_error`). Phases used: `idle`, `tables`, `done`; the contract's `files` and `failed`
  are not used (files are copied by sync-files' own queue after the link is live, and a failure is retried, never
  final).
- **The mirror's snapshot endpoints** write only captured tables: a page naming an excluded table (`sync_link`,
  sessions…) is refused 422 `unknown_table`, so a peer can never overwrite the mirror's own link.
- **Deactivation** (`settings.cloud.deactivate`): mode `standalone`, capture triggers dropped, link `off` with its
  secret erased, audited `cloud.deactivated`; every row, file, `sync_log` row and the mirror's address stay. The
  mirror keeps its copy until the cloud operator removes it; activating again needs a new mirror database (or the
  same one emptied by the operator) and a new code.

## Consequences
- Changes made between `start_seq` and the copy's reads are both in the copy and replayed from `sync_log`
  (REPLACE and DELETE are idempotent, so the mirror ends at each row's last state); no change can be missed.
  (Reviewed 2026-11-07: reading `start_seq` after the triggers left a window where an uncommitted change with a
  lower seq could be skipped; it is now read before them.)
- The cloud's release updater restarts only `ortho-clinic`; after an update the operator restarts
  `ortho-clinic-mirror@*` (migrations run at start). Every mirror on a cloud server runs that server's release, so a
  clinic server must be on the same version to pair (schema check), and a newer clinic server waits
  (`schema_behind`) until the cloud is updated.
- The mirror's reverse proxy and certificate are set up by hand (guide docs/operations/cloud-mirror.md); Ortho Core
  making codes is left for later.
- Branch note: this stream merged edition, sync-capture, sync-push and sync-files (its dependencies) instead of
  stubbing them. Their stubs were replaced by the owners' files; two joins were needed: the sync loop calls
  sync-files' `pushFiles` and the sync router checks the signature for `/files` (`r.use('/files', signedBy())`),
  because sync-files' routes expect the router to have done it.
