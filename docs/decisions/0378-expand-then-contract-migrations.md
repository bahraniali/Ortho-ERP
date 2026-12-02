# 0378 Migrations only add ("expand, then contract")

- Date: 2026-11-30 (server design ops/server-design-2026-11-17.md §7.2 and §10 item 6; owner's go 2026-11-30).
- Status: accepted; built by the development team under the owner's go 2026-11-30.

## Decision
Every migration after 0316 keeps the previous version working on the new schema, so a blue-green switch
(decisions/0379) can migrate while the old version answers, and a rollback never needs the database put back. The
release gate checks it: test/additiveMigrations.test.ts reads each file through src/db/additiveRule.ts and refuses
DROP TABLE, DROP COLUMN, RENAME, CHANGE, MODIFY, TRUNCATE and a NOT NULL column added without a default. Dropping
an index, key, constraint, trigger, procedure or view is allowed (no data the old code reads).

- A column only widened in place (longer VARCHAR, bigger integer, an ENUM with values added at the end) says why on
  a `-- widens: …` line; its MODIFY statements are then accepted.
- A removal waits two releases: the file says `-- contract: needs <version>`, naming the release whose code stopped
  using the thing; the test checks that version is older than the one being built.
- Older files (0001–0316) stay as they were; ten of them would fail the rule today.
