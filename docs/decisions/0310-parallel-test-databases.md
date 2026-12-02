# 0310 Parallel test files on per-worker databases

- Date: 2026-11-10 (owner's go 2026-11-10: "make the server test suite much faster without weakening any test")
- Status: accepted

## Why
The server suite took about 12.5 minutes on a 4-core machine (235 files). Two causes: the files ran one at a time
(`fileParallelism: false`) because they shared one database, and every file dropped every table and replayed all
163 migrations (about 2 s a file) before its first test.

## Decision
1. **One database per vitest worker**: `<TEST_DB_DATABASE>_w<VITEST_POOL_ID>` (server/test/testEnv.ts), created on
   demand; files run in parallel, each in its own process (`pool: 'forks'`, `isolate: true`), so module state
   (config, throttles, fakes on port 0) never crosses files. `TEST_DB_DATABASE` stays the prefix (default
   `ortho_clinic_test`), so worktrees and agents that pick different prefixes never share a database. Each process
   also gets its own storage folder and, beside it, the agent's update folders (they used to be `/tmp/updates` and
   `/tmp/update-status` for every run on the machine).
   Workers: one per core (`maxWorkers: '100%'`), since a file waits on MariaDB much of the time; on 4 cores 4
   workers took 154 s where 6 took 188 s.
2. **Migrate once, reset per file** (server/test/testDatabase.ts): `test/globalSetup.ts` migrates `<prefix>_tpl`
   once per run, and only when a migration or the migrator changed (a SHA-256 of their bytes, kept in the
   template's own `test_template_state` table). A worker copies the template's schema with `SHOW CREATE TABLE`
   (foreign keys and counters included; `CREATE TABLE … LIKE` drops foreign keys) once per fingerprint.
   `freshDatabase()` then TRUNCATEs only the tables a test touched (rows present, a counter that moved, or a table
   the template seeds), copies the template's rows back (`INSERT … SELECT`, today only `app_migrations`) and sets
   each counter to the template's. Measured on the dirtied state of one suite: about 0.1 s against 0.66 s for a
   TRUNCATE of all 168 tables and about 2 s for drop-and-migrate. TRUNCATE, not DELETE, so a table's counter and
   statistics start over as on a new one.
3. **Proof of equivalence**: `test/freshState.test.ts` migrates a scratch database from nothing, dirties the
   worker's database (a World, a sign-in, an emptied table with a moved counter, an emptied seeded table), resets it
   and compares every table's `SHOW CREATE TABLE` and `CHECKSUM TABLE`, and the migration list. The one difference
   kept is `app_migrations.ran_at`, the template's time, which no code reads.
4. **No MariaDB settings for tests**: relaxing `innodb_flush_log_at_trx_commit` needs a global, privileged change
   the `clinic` user cannot make; nothing under deploy/ changes.
5. `npm run test:changed` runs only the files that import something changed since the last commit (vitest
   `--changed`; `npm run test:changed -- origin/main` for a whole branch). It is a quick check while working; the
   full suite stays the gate.
6. **A real slow query found on the way**: `textColumns` in domain/system/dataKeys.ts (the data-key re-seal) used
   a per-row subquery on `information_schema.KEY_COLUMN_USAGE` that MariaDB answered by opening every table of
   every database on the server: 18 s with two dozen databases, so its test hit the 30 s limit once the run had its
   own databases. It now reads the one-column primary keys once, grouped, for DATABASE() only: the same rows in
   0.04 s. A shared production server (HestiaCP) gains the same.
7. **A real race in the root updater found on the way**: deploy/ortho-clinic-update.sh tested for a trusted key
   with `cat pinned.pem core.pem | grep -q …` under `set -o pipefail`. When grep matched and exited before cat
   had written the second file, cat died of SIGPIPE and the pipeline counted as "no key": a trusted release was
   refused (`no_trusted_key`) at random, 3 of 30 runs of updaterScript.test.ts under load. grep now reads the files
   itself (30 of 30 pass). install-clinic.sh's port check had the same shape (`ss … | grep -q .`, a used port read
   as free) and now tests the output's emptiness.
8. **Measured** (`TEST_DB_DATABASE=… npm test`, this 4-core container, other agents' runs alongside): before
   757 s (896 s on a busier machine, where dataKeys.test.ts also timed out); after 150–156 s on two gate runs
   (187 s on a busier machine), every test passing.

## Consequences
- The `clinic` user needs ALL on `ortho_clinic%` (it already has it) instead of one named test database.
- A test that depends on another file's leftovers, or on a fixed path in /tmp, now fails or races; fix the test,
  never serialise the run.
- The template and worker databases stay between runs (`<prefix>_tpl`, `<prefix>_w1…`); dropping them is always
  safe, the next run rebuilds them.
