# 0361 Desktop sync: row changes captured by MariaDB triggers into `sync_log`

- Date: 2026-11-07
- Status: accepted. Product decision docs/decisions/0357 (owner 2026-11-07); this stream follows
  docs/desktop/contract.md §5. Choices where the contract is silent were decided by the development team under the
  owner's go 2026-11-07; to review.

## Context
In desktop + cloud the clinic server is the only writer and the cloud is its mirror (0357). The mirror needs every
committed row change of the clinic's data, in commit order, without each of the hundreds of write paths having to
remember to report it.

## Decision
- **Triggers, not application hooks.** Three AFTER triggers per captured table (`sync_<table>_i|_u|_d`, a long name
  shortened with a hash) insert one row into `sync_log` (migration 0311) in the writer's own statement and
  transaction: a change is logged exactly when it commits, a rollback leaves nothing, and raw SQL, Kysely and
  migrations-in-code are all covered. `seq` (AUTO_INCREMENT) is the apply order.
- **Every table is captured unless excluded** (`SYNC_EXCLUDED_TABLES` in server/src/domain/sync/tables.ts, the
  contract's list exactly): per-server rows only (sessions, codes, nonces, heartbeats, the migration ledger, this
  server's deployment, sync, backup and Core bookkeeping). test/syncCapture.test.ts fails when a table is neither
  captured nor excluded, or an excluded name does not exist (tables of streams not merged yet are allowed to be
  missing), so a future migration cannot forget one.
- **Generated from the schema.** `ensureCaptureTriggers()` reads information_schema (stored columns in order, the
  primary key) and replaces each trigger in place with CREATE OR REPLACE TRIGGER, then drops `sync_%` triggers of
  tables that are gone or excluded. In place: a running primary never has a moment without capture (activate-cloud
  calls it on a live server).
- **Triggers exist only on a primary** (the contract's choice, kept: a mode flag checked inside every trigger would
  cost a lookup per written row on every standalone server and could capture on a mirror if the flag were wrong;
  no trigger means no cost and no risk). `matchCaptureToMode()` makes them on a primary and drops them on every
  other mode, so a server whose mode changed mid-way heals at its next start.
- **Around migrations** (main.ts and `cli migrate`): `dropCaptureBeforeMigrations()` → `migrate()` →
  `loadDeployment()` → `matchCaptureToMode()`. The contract says drop → migrate; here the triggers are dropped
  **only when a migration is pending**: with nothing to migrate the schema did not change, and keeping them means a
  second process writing during a restart (a separate `cli worker`) is not missed. A migration's own data changes
  are still never captured (the mirror runs the same migration).
- **Encoding** (contract §5): `JSON_OBJECT` of the stored columns; BLOB/BINARY as one-line base64 (TO_BASE64's line
  breaks removed); every text column through `CONCAT()` so JSON columns arrive as strings, not nested JSON (JSON_OBJECT nests any text column with a `json_valid` check, not only LONGTEXT); dates as MariaDB
  prints them in the session's time zone, which the app's pool sets to UTC. **Generated columns are left out**
  (five STORED ones today, e.g. `unit_assignments.open_visit_id`): the receiver computes them and cannot write
  them (contract §5 updated). A primary key change is a delete of OLD then an insert of NEW. A table without a
  primary key (none today) would be keyed by all its stored columns.
- `cli sync:triggers` makes the triggers match the mode and prints the number of captured tables.

## Consequences
- **Foreign key cascades are not captured**: MariaDB fires no trigger for rows an `ON DELETE CASCADE` or
  `SET NULL` changes (22 cascading and 2 set-null keys today; a test pins this). The mirror must apply a parent's
  delete with `FOREIGN_KEY_CHECKS=1` so its own identical keys cascade the same way (contract §5 note for
  sync-push).
- TRUNCATE and LOAD DATA bypass triggers; no app code uses them on a captured table (checked 2026-11-07).
- An UPDATE that changes nothing is still logged once per matched row; the mirror applies it idempotently.
- Writes made from a mysql client with another session time zone would log TIMESTAMP columns in that zone; only
  the app writes on a clinic server.
- Making the triggers takes about a second for 140 tables; the database user needs the TRIGGER privilege (the
  installer's user has ALL on its database), and SUPER or `log_bin_trust_function_creators` only if binary logging
  is switched on (the bundled MariaDB has it off).
- Writes by another process while a pending migration runs are not captured; updates stop the services first
  (windows-runtime / installer).
