# 0362 Pushing the clinic server's changes to its cloud mirror

- Date: 2026-11-07
- Status: accepted. The single-writer design and the push over signed HTTPS are the owner's (2026-11-07,
  decisions/0357); the details below were decided by the development team under the owner's go 2026-11-07; to review.

## Context
In «سرور مطب + نسخهٔ ابری» the clinic server (primary) is the only writer and the cloud copy (mirror) follows it
(decisions/0357). sync-capture's triggers write every change of a captured table into `sync_log` in the same
transaction (decisions/0361). Something has to carry those rows to the mirror over the internet, survive the
clinic's connection coming and going, and never apply a change twice or out of order. docs/desktop/contract.md §6
pins the endpoint, payload, signature and tables.

## Decision
- **Sender** (`server/src/domain/sync/push.ts`, `pushChanges`): a step of the sync loop
  (`server/src/domain/sync/loop.ts`, every SYNC_INTERVAL_SECONDS = 10 s, started where the worker runs). Only on a
  primary whose link is `live`. Reads `sync_log` after `sync_state.pushed_through` in seq order, at most
  SYNC_BATCH_ROWS (500) rows and about 4 MB of row text, and posts `{schema, from_seq, to_seq, last_change_at,
  changes}` to the mirror. Full batches follow each other in one round for up to 15 s.
- **Seq holes**: a batch stops before a missing seq unless the change right after it is over 60 s old (the
  missing seq was taken before that change was made, so its transaction has been open over a minute: it rolled
  back). The age is measured from the change after the hole, because a missing row has no time of its own.
- **Answers**: 200 moves the checkpoint to the mirror's `applied_through` and clears the failures; 409 `gap` sets
  the checkpoint to the mirror's point (logged, not counted as a failure) and the next round resends from there;
  409 `schema_behind` waits 5 minutes; anything else (unreachable, 401, 422, 5xx) waits 10 s, 30 s, 1 min, 5 min,
  then every 15 min. The mirror's point (a gap's `applied_through`, or a 200 that answers past the batch) is taken
  as the checkpoint only when this server can resend from it: a point past every seq this server made
  (`mirror_ahead`: this server restored from an older backup, or paired with another database) or behind a change
  already pruned (`mirror_behind`: the mirror restored from an older backup) is a failure with that code, since
  taking it would skip changes for good (the hole rule would pass pruned rows as rolled back); both need a new
  snapshot by the operator. `last_error` holds only a code (`network: …`, `http 422: unknown_table x`), never content.
- **Receiver** (`server/src/domain/sync/receive.ts`, `POST /api/sync/v1/changes` in `server/src/http/sync/changes.ts`):
  schema check first (the mirror's last migration name must not sort below the primary's), then in one
  transaction with foreign key checks off on that connection: lock `sync_state`, `to_seq <= applied_through` →
  no-op, `from_seq != applied_through` → 409 gap, else `applyChanges` and the new `applied_through` in the same
  transaction. Seqs inside a batch must increase within (from_seq, to_seq].
- **Apply** (`server/src/domain/sync/apply.ts`): table and column names from the peer are used only after they are
  found in the mirror's `information_schema`; base64 back to bytes for binary columns; `REPLACE INTO` for insert
  and update (extra mirror columns take defaults); `DELETE` only with exactly the table's whole primary key, so a
  malformed change can never delete more than one row. An unknown table or column refuses the batch (422) rather
  than dropping data.
- **Signature** (`server/src/domain/sync/signature.ts`, contract §6.1): HMAC-SHA256 over the tag, link, timestamp,
  nonce, method, path with query and the body's SHA-256; nonces insert-first into `sync_nonces`, pruned after
  660 s. The API is mounted before sessions with `express.raw` (8 MB). The 401 answers tell `bad_signature` from
  `replayed`; for that the router uses the parts `signedPartsOf`, `syncSignatureValid` and `takeSyncNonce`, and
  `verifySyncRequest` (which returns null for both) is built from the same parts for the other streams.
- **Pruning**: in the same step, `seq <= pushed_through` and older than SYNC_LOG_KEEP_DAYS (3), 5,000 rows per
  chunk, at most ten chunks a round.
- **Status**: `changesStatus()` in `server/src/domain/sync/state.ts` gives the contract's `changes` part (pending
  rows, lag = age of the oldest unsent change on a primary, time since the last change arrived on a mirror) for
  `cli sync:status`; edition's `syncStatus()` reads the same columns with its own SQL for the Settings page.

## Deviations from and additions to the contract
- The loop is started wherever the worker runs and each round does nothing unless `syncsData()`, instead of
  starting only when `syncsData()`: activation turns a server into a primary while it runs, and a loop that was
  never started would not push until a restart.
- The batch carries an extra `last_change_at` (ISO, the last change's `created_at`): the contract's change objects
  have no time, and the mirror's lag needs one.
- Migration 0198 also inserts the row `sync_state (id 1)`, so both sides only ever update (and lock) it.
- Additional refusals: 422 `bad_batch` (malformed body, seqs out of order, a delete without the whole primary key),
  422 `unknown_column`, 400 `bad_json`, and 422 `excluded_table` for a change to a table in
  `SYNC_EXCLUDED_TABLES` (security choice: a batch must never rewrite the mirror's own `sync_link` secret,
  `deployment` mode, `sync_state` checkpoint, `app_migrations` or `web_sessions`). The check is in the receiver,
  not in `applyChanges`, so the snapshot and handover decide their own lists.
- Sender failure codes `mirror_ahead` and `mirror_behind` (above).

## Consequences
- A clinic offline for days catches up at up to 500 rows per request back to back; nothing is lost while
  `sync_log` keeps unsent rows (they are never pruned).
- A single captured row larger than the mirror's 8 MB body limit can never be sent; none of today's tables holds
  values that large (files travel through sync-files), but a guard belongs in sync-capture if one ever could.
- `GET /api/sync/v1/state` answers `files_received: 0` until sync-files fills it in.
- Until edition and sync-capture merge, `server/src/domain/edition/edition.ts`, `server/migrations/0311_sync_log.sql`
  and `server/src/domain/sync/tables.ts` are the contract's stubs; their owners' files replace them.
