# 0363 Files to the mirror: the same sealed bytes, queued, in resumable chunks

- Date: 2026-11-07
- Status: accepted. Owner's decisions 2026-11-07 (decisions/0357: the clinic server is the only writer, files go
  clinic → cloud encrypted, same APP_KEY on both). The details below were decided by the development team under the
  owner's go 2026-11-07; to review.

## Context
A clinic server with a cloud copy (`primary`) must give its mirror every patient file, so the cloud version can
show OPGs, photos and scans. Stored files are sealed with APP_KEY, immutable (random names written once) and up to
15 MB of plain bytes; imported scans (CBCT, DICOM, STL) are the large ones. A clinic's upload link is often slow and
drops, and the mirror has the same APP_KEY, so nothing needs re-sealing.

## Decision
- **A queue of paths, not of ids.** `sync_file_queue` (migration 0313, contract §8) holds one row per stored path.
  `storeSealed` adds the row right after writing the file (`queueFileForSync`, a no-op unless this server is a
  primary), so every way a file is stored (uploads, the inbox, tasks, purchases, generated pages) is covered by one
  line. Already stored files are queued once by `enqueueAllFiles`, which activate-cloud calls after its table copy.
  The row is written outside the caller's transaction: a document insert that rolls back afterwards leaves a file
  on the mirror nobody points at, which costs only disk.
- **Same bytes, never opened.** The sender reads the sealed file from disk and the mirror writes those bytes at
  `<STORAGE_DIR>/<path>`, where its `readStored` expects them; with the same APP_KEY it opens them as the clinic
  does. Nothing on the way calls `openBuffer`.
- **Resumable chunks.** Every file starts with `GET /files/offset` and the sender follows the mirror's count, so a
  cut connection, a lost answer or a restart costs at most one chunk (`SYNC_FILE_CHUNK_BYTES`, 4 MiB). A 409
  `offset` is not a failure: it tells the sender where to go on. The mirror keeps partial bytes in
  `.incoming/<sha256(path)>.part`, checks the SHA-256 of the whole sealed file on the last chunk and only then renames
  it into place (mode 600); a mismatch drops the part and the sender starts that file again after its backoff.
- **A slow uplink still gets there.** One chunk may take 2 minutes; a timeout halves the chunk size (down to
  64 KiB) and a chunk answered in under a quarter of that doubles it back. A fixed 4 MiB chunk on a link slower
  than ~35 KB/s would time out every time and no file would ever arrive. A chunk taken resets the file's failure
  count, so the backoff counts failures in a row (found in review 2026-11-07).
- **Large imaging last.** Priority 1 for DICOM, STL or over 5 MB of sealed bytes; the queue is read by priority,
  then age, so today's photos never wait behind a CBCT.
- **One round within a budget.** `pushFiles(budgetMs = 20000)` is the sync loop's step. Each round moves at least one
  chunk (the budget is checked after a chunk), stops at the budget, and stops at the first failure: a mirror that
  is down fails every file the same way. Backoff per file: 10 s, 30 s, 1 min, 5 min, then 15 min. A path missing
  from disk is marked on its row (`missing on disk`) and the round goes on with the next file.
- **Runs while the link is `live` or `snapshot`.** The contract says "snapshot after tables"; files do not depend on
  the table copy (the snapshot empties tables, never storage), so they start as soon as the link exists. Simpler,
  and the first upload of a clinic's archive starts earlier.
- **The desktop never stores files in Ortho Core.** `storeInCore` returns null when `isDesktop()`: a desktop must
  work offline, and its copy off the PC is the mirror plus the nightly backup.
- **Path shape is the guard.** The mirror accepts only `clinics/<id>/<lowercase folders>/<32 hex>.bin` with no
  `..`, resolved under STORAGE_DIR (422 `bad_path` otherwise).
- **Signature by the router.** The area file trusts the sync router (sync-push) to verify every call and set
  `res.locals.syncLinkId`; a route without it answers 401, so a router that verified per route instead would close
  these routes, never open them. Until sync-push merges, `syncApi.ts`, `signature.ts`, `loop.ts` and the edition
  module are contract stubs (`// STUB(contract)`), and the `config.sync` block is sync-push's, copied verbatim.
- `sync_file_queue` has no `clinic_id`: it is this server's machinery for every clinic on it (the path names the
  clinic), excluded from capture, as the contract pins.

## Consequences
- A file row can reach the mirror before its bytes; until they arrive the mirror's page fails to open that file
  (the same "could not read" as a missing file). The status shows `files.pending`.
- The mirror's `GET /api/sync/v1/state` field `files_received` is sync-push's; it can count files under STORAGE_DIR
  or leave 0 — this stream adds no counter.
- Deactivating the cloud copy leaves the queue's rows; they are sent again only if the server becomes a primary.
