# Desktop edition: the contract between the work streams

Product decision: docs/decisions/0357. This file pins what fourteen streams built in parallel must agree on:
names, tables, endpoints, payloads, folders and who owns which file. A stream may add to its own area freely; it
changes anything pinned here only by editing this file in the same commit and saying so in its decision record.
Where this file and docs/DEVELOPING.md disagree, docs/DEVELOPING.md wins (doc comments, module header blocks, Persian UI
text, `clinic_id` filtering, the simplest code that meets the ask).

## 1. Streams, numbers and merge order

| # | Stream | Migration | Decision | Depends on |
|---|---|---|---|---|
| 1 | edition | 0308_edition | 0358 | — |
| 2 | windows-runtime | — | 0368 | edition |
| 3 | sync-capture | 0311_sync_log | 0361 | edition |
| 4 | sync-push | 0312_sync_push | 0362 | edition, sync-capture |
| 5 | sync-files | 0313_sync_files | 0363 | edition, sync-push |
| 6 | commands | 0314_sync_commands | 0365 | edition, sync-push |
| 7 | mirror-mode | — | 0364 | edition, commands |
| 8 | activate-cloud | 0315_cloud_activation | 0366 | edition, sync-capture, sync-push, sync-files |
| 9 | cloud-to-desktop | — | 0367 | edition, sync-push (signature), activate-cloud |
| 10 | local-auth | 0309_offline_sign_in | 0359 | edition |
| 11 | core-offline | 0310_core_offline | 0360 | edition |
| 12 | windows-backup | 0316_backups | 0369 | edition, windows-runtime (paths) |
| 13 | installer | — | 0370 | windows-runtime, windows-backup |
| 14 | winui-shell | — | 0371 | edition (status endpoint), windows-runtime (certificate) |

Merge order is the table's order. Nobody bumps versions (package.json stays 0.11.2 until the release step).

**Coding against a stream that is not merged yet:** import from the owner's module path given here. If that file is
not on your branch, create it with exactly the exported names and types pinned here, whose bodies do the least that
lets your code and tests run, and start it with `// STUB(contract): replaced by <stream> at merge.` At merge the
owner's file replaces the stub; never put logic you need into a stub. Tests must not depend on stub internals: e.g.
sync-push's tests insert `sync_log` rows by hand rather than relying on triggers. Appendix A is the edition stub,
which nearly every stream needs.

**Tests in parallel worktrees:** run with `TEST_DB_DATABASE=ortho_clinic_test_<stream>` (create it with
`mysql -uroot -e 'CREATE DATABASE IF NOT EXISTS ortho_clinic_test_<stream>'`; the `clinic` user has rights on every
`ortho_clinic%` database). A test that needs a second (mirror or cloud) database uses `<that name>_mirror`, opened
with `createDb({ database })` from server/src/db/index.ts, and migrates it with `migrate()`.

## 2. Shared files and how to touch them

Every shared file below gets **one line or one marked block per stream**. At merge, keep every block.

| File | Rule |
|---|---|
| server/src/config.ts | Add only the blocks pinned in §3, each under a comment naming the stream. |
| server/src/db/schema.ts | Your table interfaces in one block `// ---- desktop: <stream> (migration 0xxx) ----` just above `export interface DB`; your entries at the end of `DB` under the same comment. Types by hand, as today. |
| server/src/http/routes.ts | One import and one call `register<Name>Routes(s)` inside the `/settings` group (staff pages), from `server/src/http/routes/desktop/<stream>.ts`. Controllers in `server/src/http/controllers/desktop/<stream>.ts`. Exceptions: commands edits the existing portal/payment controllers (§10.4); cloud-to-desktop registers its install-page routes beside `/install` (nobody is signed in yet). |
| server/src/http/app.ts | edition mounts `/api/desktop/v1`; sync-push mounts `/api/sync/v1`; mirror-mode mounts its write guard; cloud-to-desktop mounts `handoverGuard` (a held or moved clinic is read-only on the cloud, decisions/0367). Each one line, all before sessions except the two guards (after the signed-in user, before routes). |
| server/src/http/syncApi.ts (sync-push) | Each sync stream adds one import and one call `register<Area>SyncRoutes(r)` from `server/src/http/sync/<area>.ts`. |
| server/src/http/desktopApi.ts (edition) | windows-runtime adds one line for the certificate. |
| server/src/domain/system/worker.ts | One step call and one `TickResult` key per stream (§7). mirror-mode adds the mirror gate at the top of `tick()`. |
| server/src/domain/sync/loop.ts (sync-push) | One step call per sync stream (§7). |
| server/src/main.ts | edition: `await loadDeployment()` after migrations; sync-capture: the trigger lines around `migrate`; sync-push: start/stop of the sync loop; windows-runtime: the HTTPS listener and mDNS. |
| server/src/cli.ts | One command each (§12), doc line in the header block. edition: `loadDeployment()` + `startDeploymentRefresh()` in `worker` (the worker's steps depend on the mode; decisions/0358). |
| server/src/http/inertia.ts `shared()` | edition only: the `deployment` prop (§4.3). |
| client/src/lib/settingsMenu.tsx | One item per settings page (Settings/Index.tsx renders this list; decisions/0358). Show desktop-only pages with `deployment.edition === 'desktop'` from the shared props. |
| docs/progress.md | One bullet per stream under «## Desktop edition (2026-11)». |
| docs/README.md | One map line per stream. |

## 3. Configuration keys

| Key | Default | Block in `config` | Owner |
|---|---|---|---|
| `EDITION` | `cloud` (`cloud` \| `desktop`, anything else throws at start) | `config.edition` | edition |
| `HOST` | `0.0.0.0` when desktop, else `127.0.0.1` | `config.host` (default changed) | edition |
| `DATA_DIR` | desktop: `%ProgramData%\OrthoClinic` (`process.env.ProgramData ?? 'C:\\ProgramData'`); cloud: `''` (unused) | `config.desktop.dataDir` | windows-runtime |
| `STORAGE_DIR` | desktop: `<DATA_DIR>\storage`; cloud unchanged | `config.storageDir` (default changed) | windows-runtime |
| `RELEASE_KEYS_FILE`, `CORE_UPDATES_KEY_FILE` | desktop: `<DATA_DIR>\config\release-keys.pem`, `<DATA_DIR>\config\core-updates-key.pem` | `config.core` (defaults changed) | windows-runtime |
| `LAN_TLS` | `on` when desktop, else `off` | `config.desktop.lanTls` | windows-runtime |
| `TLS_DIR` | `<DATA_DIR>\tls` | `config.desktop.tlsDir` | windows-runtime |
| `MDNS` | `on` when desktop, else `off` | `config.desktop.mdns` | windows-runtime |
| `SYNC_INTERVAL_SECONDS` | `10` | `config.sync.intervalSeconds` | sync-push |
| `SYNC_BATCH_ROWS` | `500` | `config.sync.batchRows` | sync-push |
| `SYNC_LOG_KEEP_DAYS` | `3` | `config.sync.logKeepDays` | sync-push |
| `SYNC_FILE_CHUNK_BYTES` | `4194304` (4 MiB) | `config.sync.fileChunkBytes` (created by sync-push with the others) | sync-push creates, sync-files reads |
| `MARIADB_BIN_DIR` | `''` (use PATH); the installer writes `<INSTDIR>\mariadb\bin` | `config.desktopBackup.mariadbBinDir` | windows-backup |

`UPDATES_DIR`, `UPDATE_REQUEST_DIR`, `UPDATE_STATUS_FILE` keep their rule (next to STORAGE_DIR), so on desktop they
land in `<DATA_DIR>\updates`, `<DATA_DIR>\update-request`, `<DATA_DIR>\update-status\result.json`.
`EDITION` is read once at the top of config.ts as `const EDITION = ...` so later defaults can use it (if
windows-runtime lands first it adds that same line). Constants that are product rules, not settings, stay in code:
offline verifier 30 days, Core cache 14 days, backup warning 36 hours, signature skew 300 s.

## 4. Edition and mode (stream edition)

### 4.1 Module `server/src/domain/edition/edition.ts`

```ts
export type Edition = 'cloud' | 'desktop';
export type ClinicMode = 'standalone' | 'primary' | 'mirror' | 'cloud';
export function edition(): Edition;                 // config.edition
export const isDesktop: () => boolean;              // edition() === 'desktop'
export function clinicMode(): ClinicMode;           // in-memory, loaded by loadDeployment()
export const isPrimary: () => boolean;              // mode 'primary'
export const isMirror: () => boolean;               // mode 'mirror'
export const isWriter: () => boolean;               // !isMirror()
export const syncsData: () => boolean;              // isPrimary() || isMirror()
export async function loadDeployment(): Promise<ClinicMode>;     // reads `deployment` (creates row 1 if absent); call after migrations
export function startDeploymentRefresh(): () => void;            // re-reads every 15 s (other processes see a mode change); returns stop
export async function setClinicMode(mode: ClinicMode, conn?: Conn): Promise<void>; // writes row + memory; audits `deployment.mode_changed`; throws Error on a mode the edition cannot have
export function serverId(): string;                 // deployment.server_id, stable per database
export interface SyncLink { role: 'primary' | 'mirror'; linkId: string; peerUrl: string | null; state: 'pairing' | 'snapshot' | 'live' | 'paused' | 'off'; pairedAt: Date | null; lastError: string | null; }
export async function syncLink(conn?: Conn): Promise<SyncLink | null>;
export async function syncSecret(linkId: string): Promise<string | null>;   // opened from sync_link.secret_sealed when linkId matches and state != 'off'
export async function saveSyncLink(link: Partial<SyncLink> & { secret?: string | null; pairingCodeHash?: string | null; pairingExpiresAt?: Date | null }, conn?: Conn): Promise<void>; // upsert row 1, seals the secret
export type ClinicHosting = 'here' | 'hold' | 'moved';
export async function clinicHosting(clinicId: number): Promise<{ state: ClinicHosting; movedToUrl: string | null }>; // 'here' when no row
export async function setClinicHosting(clinicId: number, state: ClinicHosting, fields?: Record<string, unknown>, conn?: Conn): Promise<void>;
export function publicUrl(): string;   // primary: the mirror's peerUrl (patients' links go through the cloud); otherwise config.appUrl
```

Valid modes: desktop → `standalone` | `primary`; cloud → `cloud` | `mirror`. Default when the row is new: desktop →
`standalone`, cloud → `cloud`. Only pairing (activate-cloud, cloud-to-desktop) and deactivation change the mode.
On a primary, edition sets `config.appUrl = publicUrl()` in `loadDeployment()` so existing SMS and payment links
point at the mirror (the LAN address means nothing to a patient).

### 4.2 Migration 0308_edition

```sql
CREATE TABLE IF NOT EXISTS deployment (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,            -- always 1
  mode VARCHAR(16) NOT NULL,                            -- standalone|primary|mirror|cloud
  server_id CHAR(32) CHARACTER SET ascii NOT NULL,      -- random hex, made once
  changed_at DATETIME(3) NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_link (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,             -- always 1: one link per server
  role VARCHAR(8) NOT NULL,                             -- primary|mirror
  link_id CHAR(32) CHARACTER SET ascii NULL,            -- random hex, made by the mirror at pairing
  peer_url VARCHAR(255) NULL,                           -- on the primary: the mirror's https base URL
  secret_sealed TEXT NULL,                              -- seal() of the 43-char base64url secret
  pairing_code_hash CHAR(64) CHARACTER SET ascii NULL,  -- mirror: sha256 hex of the normalised code
  pairing_expires_at DATETIME NULL,
  pairing_failures TINYINT UNSIGNED NOT NULL DEFAULT 0,
  state VARCHAR(10) NOT NULL,                           -- pairing|snapshot|live|paused|off
  paired_at DATETIME NULL,
  last_error VARCHAR(500) NULL,
  updated_at DATETIME(3) NOT NULL
);
CREATE TABLE IF NOT EXISTS clinic_hosting (            -- multi-clinic cloud only: a clinic handed to a desktop
  clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,          -- as clinics.id
  state VARCHAR(8) NOT NULL,                            -- hold|moved ('here' = no row, or a row with a waiting handover code, decisions/0367)
  handover_id CHAR(32) CHARACTER SET ascii NULL,
  handover_code_hash CHAR(64) CHARACTER SET ascii NULL,
  handover_expires_at DATETIME NULL,
  handover_secret_sealed TEXT NULL,
  desktop_key_sealed TEXT NULL,                         -- the desktop's APP_KEY while the handover runs; NULL after finish
  mirror_url VARCHAR(255) NULL,
  mirror_code_sealed TEXT NULL,
  moved_to_url VARCHAR(255) NULL,
  changed_at DATETIME(3) NOT NULL
);
```
Ids of `clinics`, `users` and `staff` are `INT UNSIGNED`; every new reference uses that type. Each migration starts with a comment block (what and why, its decision) like the existing ones.

### 4.3 Client prop and pages

`shared()` gets `deployment: { edition, mode, readOnly: isMirror(), lagSeconds: number | null, held: boolean }`
(`held`: the signed-in clinic's hosting is `hold` or `moved`; `lagSeconds` from `syncStatus()` on a mirror, else
null). Settings page «نسخهٔ ابری»: route `settings.cloud` GET `/settings/cloud`, `permission('settings.manage')`,
page `client/src/Pages/Settings/Cloud.tsx`, shown in Settings/Index when `isDesktop() || isMirror()`. It renders
the mode in Persian (standalone «فقط سرور مطب», primary «سرور مطب + نسخهٔ ابری», mirror «نسخهٔ ابری (آینهٔ مطب)»,
cloud «نسخهٔ ابری») and `syncStatus()`. activate-cloud adds its forms to this same page.

### 4.4 Status for the page, the shell and the dashboard: `server/src/domain/edition/status.ts`

```ts
export interface SyncStatusView {
  mode: ClinicMode;
  link: { peerUrl: string | null; state: SyncLink['state']; pairedAt: string | null } | null;
  changes: { pushedThrough: number; appliedThrough: number; pendingRows: number; lastSuccessAt: string | null; lagSeconds: number | null; failures: number; lastError: string | null } | null; // from sync_state + sync_log
  files: { pending: number; pendingBytes: number; lastSentAt: string | null } | null;   // from sync_file_queue
  commands: { pending: number } | null;                                                 // from sync_commands (mirror) or 0
  snapshot: { phase: string; tablesDone: number; tablesTotal: number; rowsSent: number } | null; // from sync_snapshot
}
export async function syncStatus(): Promise<SyncStatusView>;
```
Each part is `null` while its table does not exist (check `information_schema.tables` once per process) or
`syncsData()` is false. Status reads tables directly with SQL; it never imports the sync streams' modules.

### 4.5 Status JSON for the shell: `GET /api/desktop/v1/status`

Owner: edition (`server/src/http/desktopApi.ts`, mounted before sessions, no auth, `Cache-Control: no-store`,
answers the same on cloud). Never includes patient data, error text or secrets. Response 200:

```json
{
  "product": "ortho-clinic", "version": "0.11.2", "edition": "desktop", "mode": "standalone",
  "server_id": "9f…32hex", "server_time": "2026-11-07T06:00:00.000Z",
  "database": { "state": "ok" },
  "worker": { "state": "ok", "last_beat_at": "2026-11-07T05:59:30.000Z" },
  "sync": { "state": "off", "pending_rows": 0, "lag_seconds": null, "last_success_at": null, "files_pending": 0 },
  "backup": { "state": "off", "last_success_at": null, "folder_set": false },
  "core": { "reachable": null, "cache_valid_until": null },
  "tls": { "ca_fingerprint": "64 lowercase hex or null" }
}
```
- `database.state`: `ok` | `bad` (a `SELECT 1` failed; then the rest is defaults and status 503).
- `worker.state`: as `health()` reports (`ok` | `bad` | `off`).
- `sync.state`: `off` (not syncing) | `ok` (link live, push succeeded within 2 min or nothing pending) | `behind`
  (pending older than 2 min) | `error` (5 or more failures in a row) | `snapshot` | `paused`.
- `backup.state`: `off` (cloud edition) | `unset` (no folder) | `ok` | `late` (last success older than 36 h, or none
  36 h after install) | `failed` (last run failed) — from `backupStatus()` of windows-backup
  (`server/src/domain/backup/desktop/backup.ts`), stub if absent.
- `core.reachable`: last `coreReachable()` answer of core-offline or null; `cache_valid_until`: the latest valid-until
  of `core_cache` rows (§9) or null.
- `tls.ca_fingerprint`: `lanCaFingerprint()` of windows-runtime (§13.2) or null.

## 5. Change capture (stream sync-capture)

Module `server/src/domain/sync/capture.ts` and `server/src/domain/sync/tables.ts`:

```ts
// tables.ts
export const SYNC_EXCLUDED_TABLES: ReadonlySet<string>;  // the list below, exactly
export async function capturedTables(conn?: Conn): Promise<string[]>; // every base table in DATABASE() not excluded, sorted
// capture.ts
export async function ensureCaptureTriggers(conn?: Conn): Promise<{ tables: number }>; // (re)creates the 3 triggers of every captured table
export async function dropCaptureTriggers(conn?: Conn): Promise<number>;             // drops every trigger named sync_%
export async function currentSeq(conn?: Conn): Promise<number>;                     // MAX(seq) or 0
// added by activate-cloud (decisions/0366), for the snapshot's reads:
export async function tableShapes(conn: Conn): Promise<TableShape[]>; export function jsonObject(ref: string, columns: Column[]): string; export function ident(name: string): string;
// added by sync-capture (decisions/0361):
export function triggerName(table: string, event: 'i' | 'u' | 'd'): string;
export async function captureTriggerNames(conn?: Conn): Promise<string[]>;
export async function dropCaptureBeforeMigrations(conn?: Db): Promise<number>;      // drops only when a migration is pending
export async function matchCaptureToMode(conn?: Conn): Promise<{ tables: number }>; // ensure on a primary, drop elsewhere
```

**Triggers exist only while the mode is `primary`** (decided here: no cost and no risk on standalone, cloud and
mirror servers; a mirror must never capture what it applies). main.ts and `cli migrate` run
`dropCaptureBeforeMigrations()` (drops only when a migration is pending) → `migrate()` → `loadDeployment()` →
`matchCaptureToMode()` (`ensureCaptureTriggers()` on a primary, else `dropCaptureTriggers()`), so the
column lists always match the schema and a migration's own data changes are not captured (the mirror runs the same
migration itself). activate-cloud calls `ensureCaptureTriggers()` when it turns a server into a primary;
deactivation calls `dropCaptureTriggers()`.

Trigger names: `sync_<table>_i`, `sync_<table>_u`, `sync_<table>_d` (AFTER INSERT/UPDATE/DELETE); a name over 64
characters is `sync_` + first 40 chars + `_` + 8 hex of sha1(table) + `_i|_u|_d`. Each inserts one row:

```sql
CREATE TABLE IF NOT EXISTS sync_log (                   -- 0311_sync_log
  seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  table_name VARCHAR(64) CHARACTER SET ascii NOT NULL,
  pk LONGTEXT NOT NULL,                                 -- JSON object of the primary key columns (NEW, or OLD on delete)
  op VARCHAR(6) CHARACTER SET ascii NOT NULL,           -- insert|update|delete
  row_data LONGTEXT NULL,                               -- JSON_OBJECT of every column of NEW; NULL on delete
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY sync_log_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

Row encoding (the receiver decodes by its own `information_schema.columns`): `JSON_OBJECT('col', NEW.col, …)`;
BLOB/BINARY/VARBINARY columns as `TO_BASE64(col)`; DATE, DATETIME and TIMESTAMP as MariaDB prints them
(`'YYYY-MM-DD HH:MM:SS[.ffffff]'`, UTC as stored); JSON/LONGTEXT (every text column) as strings; numbers and NULL as JSON. An update
that changes a primary key is written as a delete of OLD then an insert of NEW (two rows, in that order).
Generated (STORED/VIRTUAL) columns are left out of `row_data`: the receiver computes them and cannot write them;
base64 is one line (sync-capture, decisions/0361). Rows a foreign key cascade changes (`ON DELETE CASCADE`/`SET NULL`)
are never captured, because MariaDB fires no trigger for them: the mirror applies a delete with
`FOREIGN_KEY_CHECKS=1` so its own identical keys cascade the same way (sync-push).

Excluded tables (`SYNC_EXCLUDED_TABLES`, exactly; anything else is captured): `app_migrations`, `web_sessions`,
`otp_codes`, `login_links`, `smile_nonces`, `space_signatures`, `system_heartbeats`, `core_settings`, `import_batches`,
`deployment`, `sync_link`, `clinic_hosting`, `sync_log`, `sync_state`, `sync_nonces`, `sync_file_queue`,
`sync_commands`, `sync_snapshot`, `offline_verifiers`, `core_outbox`, `desktop_backup_config`, `desktop_backup_runs`.
Captured on purpose: `users`, `clinics`, `data_keys` (the mirror needs the wrapped data keys; same APP_KEY),
`letter_codes`, `core_cache`, `sync_command_results`. A guard test lists every table after all migrations and fails
when one is neither captured nor excluded, and when an excluded name no longer exists only because of a typo
(names of streams not merged yet are allowed to be missing).

## 6. Pushing changes (stream sync-push)

### 6.1 Signature (module `server/src/domain/sync/signature.ts`)

```ts
export const SYNC_SIGNATURE_TAG = 'ortho-clinic-sync-v1';
export interface SyncSignedParts { linkId: string; timestamp: string; nonce: string; method: string; path: string; body: Buffer }
export function syncCanonical(p: SyncSignedParts): string;  // [tag, linkId, timestamp, nonce, METHOD, path-with-query, sha256hex(body)].join('\n')
export function syncSignature(secret: string, p: SyncSignedParts): string; // hex HMAC-SHA256, key = the secret string as UTF-8
export function signedHeaders(secret: string, linkId: string, method: string, path: string, body: Buffer): Record<string, string>;
export async function verifySyncRequest(req: express.Request, body: Buffer, secretOf: (linkId: string) => Promise<string | null>): Promise<{ linkId: string } | null>;
export async function syncFetch(target: { baseUrl: string; linkId: string; secret: string }, method: 'GET' | 'POST', path: string, body?: object | Buffer, opts?: { timeoutMs?: number; contentType?: string }): Promise<{ status: number; json<T>(): T; bytes(): Buffer }>;
```
Headers: `X-Ortho-Link`, `X-Ortho-Timestamp` (unix seconds), `X-Ortho-Nonce` (16–64 of `[A-Za-z0-9_-]`, 16 random
bytes base64url), `X-Ortho-Signature` (64 hex). Valid when |now − timestamp| ≤ 300 s, the HMAC matches
(constant time) and the nonce is new: insert-first into `sync_nonces` (as smile_nonces, decisions/0038), rows older
than 660 s deleted on the way. An unsigned, stale or replayed call → 401 `{"error":"bad_signature"|"replayed"}`
before any other work. The secret: 32 random bytes as base64url (43 chars). JSON bodies are `application/json`;
file bytes `application/octet-stream`; the signature covers the exact bytes, so `/api/sync/v1` is mounted before
sessions and the JSON parser with `express.raw({ type: '*/*', limit: '8mb' })`.

On a mirror `secretOf` is `syncSecret` (edition). On the multi-clinic cloud the handover routes use the handover's
secret (§11). The secret is never logged.

### 6.2 Endpoints (mirror side; router `server/src/http/syncApi.ts`, area file `server/src/http/sync/changes.ts`)

All errors are JSON `{"error": "<code>", ...}`. A route answers 404 `{"error":"not_mirror"}` when the server is not a
mirror (except pair and handover, §10–11).

`POST /api/sync/v1/changes`
```json
{ "schema": "0316_backups", "from_seq": 1200, "to_seq": 1700, "last_change_at": "2026-11-07T06:00:00.000Z",
  "changes": [ { "seq": 1201, "table": "patients", "op": "update", "pk": { "id": 5 }, "row": { "id": 5, "clinic_id": 1, "...": "..." } } ] }
```
- `schema`: the primary's last applied migration name. Mirror's own last migration < `schema` → 409
  `{"error":"schema_behind","mirror_schema":"…"}` (the operator updates the mirror first; the primary waits).
  A mirror ahead of the primary applies (extra columns take their defaults).
- `to_seq <= applied_through` → 200 no-op (a retry). `from_seq != applied_through` → 409
  `{"error":"gap","applied_through":N}`; the primary sets its checkpoint to N and resends from there.
- Applied in one transaction, in array order, with `SET FOREIGN_KEY_CHECKS=0` on that connection (restored in
  `finally`): insert/update → `REPLACE INTO` (FK checks off, so no cascade deletes children); delete → `DELETE …
  WHERE <pk>`. A table the mirror does not have → 422 `{"error":"unknown_table","table":"…"}`; a table in
  `SYNC_EXCLUDED_TABLES` → 422 `{"error":"excluded_table","table":"…"}` (added by sync-push, decisions/0362). Then
  `sync_state.applied_through = to_seq`, `last_change_at = created_at of the last change` (the batch's
  `last_change_at`, added by sync-push, decisions/0362).
- 200 `{"applied_through": 1700}`.

`GET /api/sync/v1/state` → 200 `{"applied_through":N,"schema":"…","version":"0.11.2","last_change_at":iso|null,"files_received":N}`.

The apply function is shared with the snapshot (activate-cloud) and the handover (cloud-to-desktop):
```ts
// server/src/domain/sync/apply.ts
export interface Change { seq?: number; table: string; op: 'insert' | 'update' | 'delete'; pk: Record<string, unknown>; row: Record<string, unknown> | null }
export async function applyChanges(tx: Tx, changes: Change[]): Promise<void>; // decodes base64 binaries by the target's column types; caller owns FK checks and the transaction
export async function withForeignKeysOff<T>(fn: (tx: Tx) => Promise<T>, conn?: Db): Promise<T>;
```

### 6.3 Sender (primary)

`server/src/domain/sync/push.ts`: `pushChanges(now?): Promise<number>` (rows pushed this round). Reads `sync_log`
after the checkpoint in seq order, at most `SYNC_BATCH_ROWS` rows. **Seq gaps:** AUTO_INCREMENT values are taken at
insert but become visible at commit, so a batch stops before the first missing seq unless the gap is older than 60
seconds (a rolled-back transaction leaves a permanent hole). Backoff on failure: 10 s, 30 s, 1 min, 5 min, then every
15 min; a 409 gap resets the checkpoint; 409 schema_behind sets `last_error = 'schema_behind'` and waits 5 min.
Pruning: rows with `seq <= pushed_through` and `created_at` older than `SYNC_LOG_KEEP_DAYS` are deleted in chunks of
5,000 by the same step. Only when `isPrimary()` and the link state is `live`.

### 6.4 Migration 0312_sync_push

```sql
CREATE TABLE IF NOT EXISTS sync_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,           -- always 1
  pushed_through BIGINT UNSIGNED NOT NULL DEFAULT 0,  -- primary: last seq the mirror confirmed
  applied_through BIGINT UNSIGNED NOT NULL DEFAULT 0, -- mirror: last seq applied
  last_change_at DATETIME(3) NULL,                    -- created_at of the last pushed/applied change (lag)
  last_attempt_at DATETIME(3) NULL,
  last_success_at DATETIME(3) NULL,
  next_attempt_at DATETIME(3) NULL,
  failures INT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(500) NULL
);
CREATE TABLE IF NOT EXISTS sync_nonces (
  nonce VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  seen_at DATETIME NOT NULL,
  KEY sync_nonces_seen (seen_at)
);
```
Lag on a mirror = now − `last_change_at` while the primary has pending rows; the mirror only knows its own side, so
the page shows «آخرین تغییر رسیده: …».

## 7. Background work

The regular worker (`tick()`, every 60 s) and a separate **sync loop** (`server/src/domain/sync/loop.ts`, owner
sync-push: `startSyncLoop(): () => void`, every `SYNC_INTERVAL_SECONDS`, never two rounds at once, beats
`beat('sync')`; started in main.ts and `cli worker` where the worker runs; each round does nothing unless
`syncsData()`, so a mode set by activation is picked up without a restart, decisions/0362). Steps, in order:

| Where | Step function (module) | `TickResult` key | Owner | Runs when |
|---|---|---|---|---|
| sync loop | `runSnapshotStep()` (domain/sync/snapshot.ts) | — | activate-cloud | primary, link `snapshot` |
| sync loop | `pushChanges()` (domain/sync/push.ts) | — | sync-push | primary, link `live` |
| sync loop | `pullCommands()` (domain/sync/commands.ts) | — | commands | primary, link `live` |
| sync loop | `pushFiles(budgetMs = 20000)` (domain/sync/files.ts) | — | sync-files | primary, link `live` or `snapshot` after tables |
| worker | `sendQueuedCoreMessages()` (domain/messaging/coreOutbox.ts) | `coreQueued` | core-offline | writer |
| worker | `refreshCoreCache()` (domain/system/coreCache.ts) | `coreCache` | core-offline | writer, Core connected |
| worker | `runDueBackup()` (domain/backup/desktop/backup.ts) | `backups` | windows-backup | desktop |
| worker | mirror gate at the top of `tick()`: `if (isMirror()) return mirrorTick(now)` (domain/sync/mirror.ts) | — | mirror-mode | mirror |

`mirrorTick` runs only the heartbeat, nonce pruning and the reload of data keys; never reminders, SMS, automations,
Core reports or anything that writes a captured table (the primary does them).

## 8. Files (stream sync-files)

Stored files are immutable (random names, written once with `wx`), so a file is copied once and never updated.
Module `server/src/domain/sync/files.ts`:
```ts
export async function queueFileForSync(relPath: string, size: number, mime: string | null, conn?: Conn): Promise<void>; // no-op unless isPrimary()
export async function enqueueAllFiles(): Promise<number>;    // every stored path in documents.file_path/original_path/corrected_path, inbox_files.file_path, task_files.path, purchases.scan_path (not core:)
export async function pushFiles(budgetMs?: number): Promise<number>;
```
sync-files owns the two edits to `server/src/domain/files/files.ts`: `storeSealed` calls `queueFileForSync` after
the write, and `storeInCore` returns null when `isDesktop()` (a desktop never keeps files in Core: it must work
offline). A file is "large" (priority 1, sent after every priority 0 file) when its mime is DICOM or STL, or it is
over 5 MB.

```sql
CREATE TABLE IF NOT EXISTS sync_file_queue (            -- 0313_sync_files
  path VARCHAR(255) CHARACTER SET ascii NOT NULL PRIMARY KEY,  -- relative to STORAGE_DIR, posix slashes
  size BIGINT UNSIGNED NOT NULL,                       -- sealed bytes on disk
  priority TINYINT UNSIGNED NOT NULL DEFAULT 0,        -- 0 normal, 1 large imaging
  queued_at DATETIME(3) NOT NULL,
  sent_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NULL,
  sent_at DATETIME(3) NULL,
  last_error VARCHAR(500) NULL,
  KEY sync_file_queue_next (sent_at, priority, queued_at)
);
```

Endpoints (area file `server/src/http/sync/files.ts`, signed as §6.1; `path` query value URL-encoded):
- `GET /api/sync/v1/files/offset?path=…` → `{"received": N, "complete": bool}` (0 when unknown).
- `POST /api/sync/v1/files/chunk?path=…&offset=N&size=TOTAL&sha256=HEX` body = sealed bytes (≤
  `SYNC_FILE_CHUNK_BYTES`) → `{"received": N, "complete": bool}`. `offset` ≠ what the mirror holds → 409
  `{"error":"offset","received":N}`. Partial bytes in `<STORAGE_DIR>/.incoming/<sha256(path)>.part`; on the last chunk
  the SHA-256 of the whole sealed file is checked and the file renamed to `<STORAGE_DIR>/<path>` (mode 600);
  a mismatch deletes the part → 422 `{"error":"checksum"}`. An existing complete file → `complete: true`.
- `path` must match `^clinics/\d+/[a-z0-9_/-]+/[0-9a-f]{32}\.bin$` with no `..`; anything else → 422
  `{"error":"bad_path"}`. Never decrypted in transit or at rest.

## 9. Core while offline (stream core-offline) and sign-in without Core (stream local-auth)

core-offline, migration 0310_core_offline:
```sql
CREATE TABLE IF NOT EXISTS core_cache (                 -- captured: the mirror reads, never calls Core for these
  cache_key VARCHAR(190) CHARACTER SET ascii NOT NULL PRIMARY KEY,  -- 'modules:<account>', 'packages:<account>', 'plans', …
  clinic_id INT UNSIGNED NULL,
  body LONGTEXT NOT NULL,                              -- Core's JSON answer
  fetched_at DATETIME(3) NOT NULL,
  KEY core_cache_clinic (clinic_id)
);
CREATE TABLE IF NOT EXISTS core_outbox (                -- excluded: writer-only machinery
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  clinic_id INT UNSIGNED NOT NULL,
  idempotency_key VARCHAR(120) CHARACTER SET ascii NOT NULL UNIQUE,
  message_sealed LONGTEXT NOT NULL,                    -- seal(JSON of OutgoingMessage)
  status VARCHAR(8) NOT NULL,                          -- queued|sent|failed
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL,
  sent_at DATETIME(3) NULL,
  KEY core_outbox_due (status, next_attempt_at),
  KEY core_outbox_clinic (clinic_id)
);
```
Module paths and names: `server/src/domain/system/connectivity.ts` `coreReachable(): Promise<boolean>` (cached 60 s,
the last answer readable sync as `lastCoreReachable(): boolean | null`); `server/src/domain/system/coreCache.ts`
`CORE_CACHE_VALID_DAYS = 14`, `cachedCore<T>(key, clinicId, fetch: () => Promise<T>): Promise<{ value: T; fetchedAt: Date; stale: boolean } | null>`;
`server/src/http/needsInternet.ts` middleware `needsInternet` and `NEEDS_INTERNET_MESSAGE = 'این بخش به اینترنت نیاز دارد'`.
After 14 days the cache still answers (`stale: true`) and the page shows a warning; clinic work is never blocked.
On a mirror, module and package reads use `core_cache` only. Messages: when Core cannot be reached,
`sendClinicMessage` puts the message in `core_outbox` with its idempotency key and the worker sends it later with
the same key.

local-auth, migration 0309_offline_sign_in, module `server/src/domain/identity/offlineSignIn.ts`:
```sql
CREATE TABLE IF NOT EXISTS offline_verifiers (          -- excluded: password-equivalent, stays on this server
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,           -- as users.id
  verifier VARCHAR(255) NOT NULL,                      -- bcrypt of the password
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL                      -- created_at + 30 days
);
```
Only on the desktop edition. A user without a local hash on a desktop where Core sign-in is off sees
«رمز این حساب هنوز روی سرور مطب ساخته نشده؛ از مدیر مطب بخواهید رمز تازه بگذارد.» (cloud-to-desktop relies on it).

## 10. Commands from the cloud (stream commands)

### 10.1 Tables, migration 0314_sync_commands

```sql
CREATE TABLE IF NOT EXISTS sync_commands (              -- mirror-local (excluded); empty on a primary
  id VARCHAR(32) CHARACTER SET ascii NOT NULL PRIMARY KEY,   -- time-sortable: base36 ms (9 chars, zero-padded) + 16 hex random
  clinic_id INT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  payload_sealed LONGTEXT NOT NULL,                    -- seal(JSON payload): it holds patients' data
  idempotency_key VARCHAR(120) CHARACTER SET ascii NOT NULL,
  actor LONGTEXT NOT NULL,                             -- JSON CommandActor
  status VARCHAR(8) NOT NULL,                          -- draft|pending
  file_path VARCHAR(255) NULL,                         -- sealed bytes at <STORAGE_DIR>/commands/<id>.bin
  created_at DATETIME(3) NOT NULL,
  taken_at DATETIME(3) NULL,                           -- last time the primary pulled it
  UNIQUE KEY sync_commands_idem (clinic_id, idempotency_key),
  KEY sync_commands_pending (status, id)
);
CREATE TABLE IF NOT EXISTS sync_command_results (       -- written on the primary, captured, reaches the mirror by sync
  command_id VARCHAR(32) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  clinic_id INT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  status VARCHAR(8) NOT NULL,                          -- applied|rejected
  result LONGTEXT NULL,                                -- JSON, e.g. {"appointment_id":12}
  reason VARCHAR(500) NULL,                            -- Persian, SMS-ready, for rejected
  applied_at DATETIME(3) NOT NULL,
  KEY sync_command_results_clinic (clinic_id)
);
```
A command's status as seen anywhere: the result row's status when it exists, else `sync_commands.status`.

### 10.2 Module `server/src/domain/sync/commands.ts`

```ts
export type CommandType = 'portal.booking' | 'payment.online' | 'lead.intake' | 'app.message' | 'app.photo' | 'doctor.note' | 'audit.event';
export interface CommandActor { kind: 'portal' | 'staff' | 'lab' | 'smile' | 'ortho_ir' | 'system'; userId?: number; staffId?: number; mobile?: string }
export interface Command { id: string; clinicId: number; type: CommandType; payload: Record<string, unknown>; idempotencyKey: string; actor: CommandActor; createdAt: Date; hasFile: boolean }
export type CommandOutcome = { status: 'applied'; result?: Record<string, unknown> } | { status: 'rejected'; reason: string; result?: Record<string, unknown> };
export async function enqueueCommand(input: { clinicId: number; type: CommandType; payload: Record<string, unknown>; idempotencyKey: string; actor: CommandActor; file?: Buffer /* already sealed */; status?: 'draft' | 'pending' }): Promise<{ id: string; created: boolean }>; // mirror only; same key → the existing id
export async function markCommandPending(id: string, patch?: Record<string, unknown>): Promise<void>; // draft → pending (payment verified); patch merged into the payload (commands, decisions/0365)
export async function commandStatus(id: string): Promise<{ status: 'draft' | 'pending' | 'applied' | 'rejected'; reason: string | null; result: Record<string, unknown> | null }>;
export function registerCommandHandler(type: CommandType, handler: (cmd: Command, tx: Tx) => Promise<CommandOutcome>): void; // primary
export async function pullCommands(): Promise<number>;                 // primary, sync loop step
```
The primary applies each command in one transaction: skip when `sync_command_results` already has the id; run the
handler as the right actor through the existing domain function; insert the result row in the same transaction.
A handler that throws a ValidationError → `rejected` with its Persian message; any other error leaves the command
for the next round (logged). A rejected portal booking is told to the patient by SMS from the primary, which runs
messaging.

### 10.3 Endpoints (area file `server/src/http/sync/commands.ts`, signed as §6.1, mirror only)

- `POST /api/sync/v1/commands/pull` body `{"after": "<id or empty>", "limit": 50}` → 200
  `{"commands": [{"id","clinic_id","type","payload":{},"idempotency_key","actor":{},"created_at","has_file":false}]}`:
  status `pending`, no result row yet, `id > after`, ordered by id; stamps `taken_at`.
- `GET /api/sync/v1/commands/<id>/file` → the sealed bytes (`application/octet-stream`), 404 when none.

### 10.4 Command types and payloads (v1)

| Type | Idempotency key | Payload (required fields) | Applied on the primary through |
|---|---|---|---|
| `portal.booking` | `portal:<mobile>:<client key>` | `{patient_id, stage_instance_id, day:"YYYY-MM-DD", start:"HH:MM", mobile}` | `portalBook` (domain/portal/portal.ts); taken slot → rejected «این نوبت دیگر آزاد نیست؛ لطفاً زمان دیگری انتخاب کنید.» |
| `payment.online` | `zarinpal:<authority>` | `{appointment_id, patient_id, amount_rials, authority, ref_id, card_pan:null\|string, verified_at, mobile}` | the payments domain (recorded as verified; never verified twice) |
| `lead.intake` | `<source>:<external id>` | `{source:"ortho_ir"\|"smile", external_id, body:{…the original request…}}` | the existing lead intake (domain/smile/smile.ts, domain/ortho) |
| `app.message` | `app:<lab message id>` | `{patient_id, text, sent_at, external_id}` | the app inbox domain |
| `app.photo` | `app:<lab photo id>` | `{patient_id, kind, taken_at, external_id, mime}` + file | domain/app/telePhotos.ts |
| `doctor.note` | `note:<user id>:<client key>` | `{patient_id, text}` with actor staff | the notes domain, as that staff member |
| `audit.event` | `audit:<random>` | `{action, subject:{type,id}, data, at, user_id, ip}` | `audit()` with the original time and actor (handler owned by mirror-mode) |

`payment.online`: on a mirror the portal's «پرداخت آنلاین» creates a `draft` command holding the authority, the
callback verifies with Zarinpal on the mirror and calls `markCommandPending`; until the primary applies it the
portal shows «پرداخت شما ثبت شد و به مطب فرستاده می‌شود». commands wires the mirror branches in the existing entry
points (portal book, pay online + callback, smileApi, Ortho.ir hook, appApi messages and photos) with
`if (isMirror()) …enqueueCommand…`, and adds each to mirror-mode's allow-list (§10.5). A stream may add optional
payload fields; required ones change only here.

### 10.5 Mirror write guard (stream mirror-mode)

`server/src/domain/sync/mirror.ts` + `server/src/http/mirrorGuard.ts`:
```ts
export const MIRROR_BANNER = 'این نسخه آینهٔ مطب است؛ تغییرها به مطب فرستاده می‌شوند';
export const MIRROR_WRITE_ALLOW: { routeNames: Set<string>; pathPrefixes: string[] }; // includes COMMAND_WRITE_ENTRY_POINTS of domain/sync/commandIntake.ts (commands)
export const mirrorWriteGuard: express.RequestHandler; // non-GET/HEAD on a mirror, not allowed → 423 JSON or flash + back with MIRROR_BANNER
export async function mirrorTick(now?: Date): Promise<MirrorTickResult>; // { nonces }; tick() returns TickResult | MirrorTickResult
export { MIRROR_BANNER, MirrorWriteRefused, asReplication } from '../../db/mirrorWrites.js'; // re-exported (mirror-mode, decisions/0364)
// server/src/db/mirrorWrites.ts: MIRROR_BANNER, class MirrorWriteRefused extends HttpError (423),
// asReplication<T>(fn: () => T): T, mirrorWritePlugin (installed by createDb)
```
Always allowed: `/api/sync/v1/*`, sign-in and sign-out (staff and portal, codes), the payment callback. Must also
guarantee that **no code path writes a captured table on a mirror** (e.g. `audit()` from GET pages becomes an
`audit.event` command): a database-level check (a Kysely plugin refusing INSERT/UPDATE/DELETE/REPLACE on captured
tables unless inside `applyChanges` or the snapshot) is the suggested way; mirror-local tables (the excluded list)
stay writable.
As built (decisions/0364): the plugin checks query-builder writes only; raw SQL (migrations, `applyChanges`, the
snapshot) passes. A replication path that writes captured tables with the builder wraps it in `asReplication()`.
app.ts's error handler answers `MirrorWriteRefused` like the guard (JSON 423 when the request has no session).
The guard allows `MIRROR_WRITE_ALLOW` plus commands' `COMMAND_WRITE_ENTRY_POINTS` (domain/sync/commandIntake.ts),
joined in mirrorGuard.ts.

## 11. Activating the cloud copy (stream activate-cloud) and moving a cloud clinic to the desktop (stream cloud-to-desktop)

### 11.1 Pairing a mirror (activate-cloud)

Cloud side: a new mirror is a separate instance of the cloud app (own process, own database
`ortho_clinic_m_<name>`, own STORAGE_DIR, own https subdomain), made by `deploy/mirror/new-mirror.sh <name>`
(operator guide docs/operations/cloud-mirror.md, Persian). In it, `cli mirror:pair-code` sets mode `mirror`, stores
a code (12 chars of Crockford base32 shown as `XXXX-XXXX-XXXX`, sha256 of the normalised code in
`sync_link.pairing_code_hash`, valid 24 h, 5 failures burn it) and prints it.

`POST /api/sync/v1/pair` (not HMAC-signed; the code is the credential; throttled 5 per 10 min per IP):
```json
{ "code": "ABCD-EFGH-JKMN", "server_id": "…", "schema": "0316_backups", "version": "0.11.2", "clinics": [{"id":1,"name":"…"}], "app_key_box": "base64" }
```
→ 200 `{"link_id":"32hex","secret_box":"base64","mirror_schema":"…","mirror_version":"…"}`. **Boxes:** AES-256-GCM,
`base64(iv 12 | tag 16 | ciphertext)`, key = HKDF-SHA256(ikm = normalised code (upper case, no dashes), salt =
`ortho-clinic-pair`, info = `app-key` or `sync-secret`, 32 bytes). The mirror then writes `APP_KEY=<key>` into its
ENV_FILE (atomic rename) and exits 0 after answering, so its service manager restarts it with the clinic's key (its
database is empty before pairing, so nothing was sealed with its first key). Errors: 401 `{"error":"bad_code"}`,
409 `{"error":"already_paired"}`, 409 `{"error":"schema_mismatch"}` when the schemas differ. Added by activate-cloud
(decisions/0366): 404 `{"error":"not_mirror"}` when the server is not a mirror waiting to pair, 422
`{"error":"bad_box"}` when the code is right but the APP_KEY box does not open; the mirror switches its own key in
memory before it seals the secret.

Desktop side, page «نسخهٔ ابری» (§4.3): form address + code → `POST /settings/cloud/activate`
(`settings.cloud.activate`); then `saveSyncLink({role:'primary', state:'snapshot', …})`, `setClinicMode('primary')`,
`ensureCaptureTriggers()`, `sync_snapshot` started with `start_seq = currentSeq()`. `POST /settings/cloud/deactivate`
(`settings.cloud.deactivate`): mode `standalone`, `dropCaptureTriggers()`, link `off` and secret removed; local data
kept.

### 11.2 Snapshot (activate-cloud), migration 0315_cloud_activation

```sql
CREATE TABLE IF NOT EXISTS sync_snapshot (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,            -- always 1
  phase VARCHAR(8) NOT NULL,                           -- idle|tables|files|done|failed
  start_seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
  table_name VARCHAR(64) NULL,                         -- table in progress
  after_pk LONGTEXT NULL,                              -- JSON pk of the last row sent (keyset paging)
  tables_done INT UNSIGNED NOT NULL DEFAULT 0,
  tables_total INT UNSIGNED NOT NULL DEFAULT 0,
  rows_sent BIGINT UNSIGNED NOT NULL DEFAULT 0,
  started_at DATETIME(3) NULL,
  finished_at DATETIME(3) NULL,
  last_error VARCHAR(500) NULL
);
```
Signed endpoints (area file `server/src/http/sync/snapshot.ts`, mirror only):
- `POST /api/sync/v1/snapshot/begin` `{"schema","start_seq"}` → empties every captured table on the mirror (FK off),
  `{"ok":true}`.
- `POST /api/sync/v1/snapshot/rows` `{"table","rows":[{…row as §5…}]}` → `applyChanges` as inserts, `{"ok":true}`.
- `POST /api/sync/v1/snapshot/end` `{"start_seq"}` → `applied_through = start_seq`, `{"ok":true}`.
Then the primary sets `sync_state.pushed_through = start_seq`, calls `enqueueAllFiles()`, sets the link `live`.
As built (activate-cloud, decisions/0366): phases used are `idle`, `tables`, `done` (`files` and `failed` are not
used: files follow sync-files' queue once live, and a failed page is retried); rows are read with capture.ts's
`tableShapes`/`jsonObject`/`ident` (exported for this); `snapshot/rows` refuses an excluded table (422
`unknown_table`). Activation reads `start_seq` before it makes the triggers (nothing can write `sync_log` then),
makes them before the pairing call, and drops them again on a failure; one activation runs at a time.
Changes made during the copy are in `sync_log` after `start_seq` and are replayed (REPLACE and DELETE are
idempotent).

### 11.3 Handover from the multi-clinic cloud (cloud-to-desktop)

Cloud side (mode `cloud`): `cli clinic:handover-code <clinicId> [--mirror-url URL --mirror-code CODE]` writes
`clinic_hosting` (hash of a code like §11.1, 24 h) and prints the code. Desktop side: on a fresh desktop install
with no clinic, the Install page offers «انتقال مطب ابری به این سرور» (address + code + the owner's mobile in the
cloud + their new local password); it must be the same schema version as the cloud.

Endpoints on the cloud (area file `server/src/multiClinic/handoverRoutes.ts`, the multi-clinic package, decisions/0372, answered only in mode `cloud`):
- `POST /api/sync/v1/handover/begin` (code-authenticated like pair) `{"code","server_id","schema","app_key_box","owner_mobile"}` →
  `{"handover_id","secret_box","clinic":{"id","name"},"tables":[{"name","rows"}],"files":{"count","bytes"}}`;
  the clinic's hosting becomes `hold` (its staff see «انتقال مطب به سرور مطب در جریان است؛ تا پایان آن تغییری ثبت
  نمی‌شود» and every write for that clinic is refused).
- Signed with the handover secret (`X-Ortho-Link` = handover_id):
  `POST /api/sync/v1/handover/rows` `{"table","after":pk|null,"limit":500}` → `{"rows":[…],"sum","next":pk|null}`
  (`sum`: XOR of the page's row fingerprints, a decimal string, taken before re-sealing);
  `POST /api/sync/v1/handover/files` `{"after":path|null,"limit":500}` → `{"files":[{"path","to","size"}],"next"}`
  (`path` as stored on the cloud, `to` where the desktop keeps it);
  `GET /api/sync/v1/handover/file?path=<path>` → sealed bytes; `POST /api/sync/v1/handover/finish`
  `{"rows":{"<table>":count},"sums":{"<table>":xor of its pages' sums},"files":n}` → `{"mirror":{"url","code"}|null}`
  (hosting `moved`, desktop key erased; repeatable once moved), or 409 `{"error":"changed","tables":[…]}` when a
  count or sum differs (copy those again; the sums catch an update during the hold);
  `POST /api/sync/v1/handover/cancel` → hosting back to `here`. Errors of begin: 401 bad_code, 409 schema_mismatch
  (`cloud_schema`), 400 bad_box, 422 not_owner; 404 not_cloud anywhere but mode `cloud`.

Rules: only that clinic's rows: tables with `clinic_id` filtered by it; child tables without `clinic_id` through a
declared parent map (e.g. `patient_medical` → `patients`, `staff_permissions` → `staff`); `users` only those with a
`staff` row in that clinic; `clinics` only its row; a guard test fails on any table neither filtered, mapped nor
skipped. **Re-keying:** the cloud opens every sealed value with its own keys and re-seals it under the desktop's
APP_KEY (v1 form), recomputes blind indexes with that key, and re-seals every file the same way, so the cloud's
APP_KEY never leaves the cloud; `data_keys` is not copied. Files kept in Core (`core:<id>`) are fetched, re-sealed
and written as `clinics/<clinic>/core/<id>.bin`, and the path columns rewritten to it. Ids stay identical. After
finish the desktop is `standalone`; when `mirror` came back it calls activate-cloud's
`activateCloud(url, code)` (`server/src/domain/sync/activation.ts`) so the cloud becomes its mirror. The clinic's
rows stay in the multi-clinic database, read-only, until the owner decides otherwise.

## 12. CLI commands

| Command | Owner |
|---|---|
| `mirror:pair-code` | activate-cloud |
| `clinic:handover-code <clinicId> [--mirror-url URL --mirror-code CODE]`, `clinic:handover-code <clinicId> --cancel` | cloud-to-desktop |
| `sync:triggers` (recreate, prints the count) and `sync:status` | sync-capture / sync-push |
| `lan:cert` (make or renew the LAN certificates, print the CA fingerprint and the cert path) | windows-runtime |
| `desktop-backup:now [--reason manual\|update]`, `desktop-backup:list`, `desktop-backup:restore <dump> [--dry-run] [--yes]` | windows-backup |

## 13. Windows (streams windows-runtime, windows-backup, installer, winui-shell)

### 13.1 Folders

```
C:\Program Files\Ortho Clinic\            INSTDIR (read-only for the services)
  node\node.exe                           Node 22 win-x64
  mariadb\bin\mysqld.exe, mysqldump.exe…  MariaDB 11.4 LTS winx64
  app\server\{dist,migrations,node_modules,package.json}, app\client\dist
  winsw\OrthoClinicDB.exe + .xml, winsw\OrthoClinicServer.exe + .xml
  scripts\*.ps1                           deploy/windows/*.ps1
  shell\OrthoClinic.Desktop.exe           later (winui-shell); the installer's hook
%ProgramData%\OrthoClinic\                DATA_DIR (ACL: SYSTEM, Administrators, the service accounts)
  config\.env                             ENV_FILE (WinSW passes ENV_FILE=<this>)
  config\release-keys.pem, config\core-updates-key.pem
  db\                                     MariaDB datadir
  storage\                                STORAGE_DIR (sealed files)
  tls\ca.crt, ca.key, server.crt, server.key
  logs\  updates\  update-request\  update-status\result.json
  backup-state\                           windows-backup's scratch, if any
```
Services: `OrthoClinicDB` (MariaDB, 127.0.0.1, port **3307** to avoid another MySQL on the PC) and
`OrthoClinicServer` (Node, `node app\server\dist\main.js`). Database `ortho_clinic`, user `clinic` with a random
password, root with a random password kept only in `.env` as `DB_ROOT_PASSWORD` for backups' restore. Firewall:
inbound TCP 8100 and UDP 5353, private profile only. `.env` written by the installer: `EDITION=desktop`,
`NODE_ENV=production`, `APP_KEY`, `INSTALL_KEY`, `DB_HOST=127.0.0.1`, `DB_PORT=3307`, `DB_DATABASE=ortho_clinic`,
`DB_USERNAME=clinic`, `DB_PASSWORD`, `DATA_DIR`, `PORT=8100`, `SMS_DRIVER=off`, `PAYMENT_DRIVER=zarinpal`,
`CLIENT_DIR=<INSTDIR>\app\client\dist`, `MARIADB_BIN_DIR=<INSTDIR>\mariadb\bin`, `RUN_WORKER=true`.

### 13.2 LAN HTTPS and discovery (windows-runtime)

`server/src/domain/system/lan.ts`: `ensureLanCertificates(): Promise<{ caFingerprint: string; certFile: string; keyFile: string }>`
and `lanCaFingerprint(): string | null`. A private CA (`ca.crt`, 10 years) issues the server certificate
(`server.crt`, 825 days, SAN: localhost, 127.0.0.1, the computer name, `<name>.local`, every current IPv4); the
server certificate is reissued when an address appears that it lacks or 30 days before it ends, so pins never
break: **what is pinned is the CA's fingerprint**, lowercase hex SHA-256 of the CA certificate's DER (shown grouped
as `AB:CD:…`). A pure-JS dependency makes the certificates (no OpenSSL binary on Windows). With `LAN_TLS` on, main.ts
listens with HTTPS on `HOST:PORT`. `GET /api/desktop/v1/ca.crt` serves the CA certificate (PEM, no auth).
mDNS/DNS-SD with `MDNS` on: service `_ortho-clinic._tcp`, instance name = first clinic's name (else the computer
name), port = PORT, TXT `v=1`, `id=<server_id>`, `fp=<CA fingerprint hex>`, `ver=<version>`, `mode=<mode>`.
QR and manual link format: `orthoclinic://connect?url=<urlencoded https://ip:port>&fp=<hex>&id=<server_id>`, shown
on «سرور مطب» (route `settings.server`, page `client/src/Pages/Settings/Server.tsx`, desktop only, owner
windows-runtime) with the LAN addresses and the fingerprint.

### 13.3 Updates on Windows (windows-runtime)

The Core agent is unchanged up to the hand-off: it drops the verified package (`<id>.zip`, `<id>.zip.sig`,
`request`) into `UPDATE_REQUEST_DIR` and reads `UPDATE_STATUS_FILE`, as on Linux. The package for Windows is
`ortho-clinic-win-<version>.zip` (root: `app\…` as §13.1 and `release-requires.json`), built by the installer's
script. `deploy/windows/update.ps1`, run every minute as SYSTEM by the scheduled task `OrthoClinicUpdate`: checks the
signature again with the installed app's `node scripts\verify-release.mjs` (Ed25519 against the pinned keys and
Core's updates key; never code from the package), runs `cli desktop-backup:now --reason update`, stops `OrthoClinicServer`,
moves `app` to `app.prev` and unpacks the new `app`, starts the service, waits up to 120 s for `/health` ok; on
failure stops it, restores `app.prev`, restores the pre-update dump with `cli desktop-backup:restore <dump> --yes`, starts
it again, and writes `result.json` (`{"id","status":"installed"|"rolled_back"|"failed","version","message"}`).
Ortho Core must list the desktop as its own product (`ortho-clinic-desktop`) to hand out this asset (decisions/0357
open question).

### 13.4 Backups (windows-backup), migration 0316_backups

```sql
CREATE TABLE IF NOT EXISTS desktop_backup_config (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,            -- always 1
  folder VARCHAR(500) NULL,                            -- e.g. D:\OrthoClinicBackups or a USB folder
  keep_days SMALLINT UNSIGNED NOT NULL DEFAULT 14,
  hour TINYINT UNSIGNED NOT NULL DEFAULT 2,            -- local (Tehran) hour of the nightly run
  updated_at DATETIME(3) NOT NULL
);
CREATE TABLE IF NOT EXISTS desktop_backup_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reason VARCHAR(8) NOT NULL,                          -- schedule|manual|update
  status VARCHAR(8) NOT NULL,                          -- running|ok|failed
  folder VARCHAR(500) NOT NULL,
  dump_file VARCHAR(500) NULL,
  dump_bytes BIGINT UNSIGNED NULL,
  files_copied INT UNSIGNED NOT NULL DEFAULT 0,
  error VARCHAR(500) NULL,
  started_at DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NULL,
  KEY desktop_backup_runs_started (started_at)
);
```
Layout in the chosen folder: `<folder>\OrthoClinic\db\ortho-clinic-<YYYYMMDD-HHmm>.sql.gz` (mysqldump
`--single-transaction --skip-triggers --no-tablespaces --routines`, the sync triggers are made again at start) and
`<folder>\OrthoClinic\storage\…` (a copy of STORAGE_DIR; files are immutable, so only new ones are copied and none is
ever deleted). Retention deletes dumps older than `keep_days` but always keeps the newest successful one. A run is
due when none succeeded since the last scheduled time (a PC that was off at 2 o'clock backs up when it starts).
`server/src/domain/backup/desktop/backup.ts` exports `backupStatus(): Promise<{ state: 'off'|'unset'|'ok'|'late'|'failed'; lastSuccessAt: Date | null; folderSet: boolean }>`
and `runDueBackup()`. The dashboard shows «پشتیبان‌گیری بیش از ۳۶ ساعت است انجام نشده است» to holders of
`settings.manage` when the state is `late`, `failed` or `unset`. Page «پشتیبان‌گیری»: route `settings.desktop_backup`,
`client/src/Pages/Settings/DesktopBackup.tsx`, desktop only.

### 13.5 Installer and shell

- installer: `scripts/build-windows.sh` → `release/windows/OrthoClinicSetup-<version>.exe` and the update package
  `release/windows/ortho-clinic-win-<version>.zip`; NSIS script `deploy/windows/installer.nsi`; PowerShell helpers
  in `deploy/windows/` (`install-server.ps1`, `install-client.ps1`, `update.ps1` is windows-runtime's,
  `trust-server.ps1`: fetch `/api/desktop/v1/ca.crt` from the address the user typed, compare the fingerprint's
  first 16 hex characters (at least) the user reads from «سرور مطب», the shell's short code, import into LocalMachine\Root). The client shortcut runs
  `shell\OrthoClinic.Desktop.exe` when it exists, else `msedge --app=https://<server>:8100`.
- winui-shell: `desktop/OrthoClinic.Desktop` (README with `dotnet publish` steps); reads §4.5's JSON, discovers
  §13.2's mDNS service, pins the CA fingerprint (WebView2 `ServerCertificateErrorDetected`: allow only when the
  chain's root matches the pin), checks the two Windows services by name (`OrthoClinicDB`, `OrthoClinicServer`).
  It writes its settings to `%LOCALAPPDATA%\OrthoClinic\shell.json` (`{"role":"server"|"client","url","fp","server_id"}`).
  Added by winui-shell (decisions/0371): the pinned CA certificate is kept beside it as `ca.crt`; `dotnet publish`
  writes the shell to `desktop/OrthoClinic.Desktop/publish/` (built on Windows), and the installer copies that
  folder to `<INSTDIR>\shell\` when it holds `OrthoClinic.Desktop.exe`.

## 14. Decisions and docs per stream

Each stream writes `docs/decisions/<its number>-<slug>.md` (Context, Decision, Consequences; "decided by the build
thread under the owner's go 2026-11-07; to review" for anything the owner did not decide), its bullet in
docs/progress.md and its map line in docs/README.md. Persian operator guides: installer
`docs/operations/desktop-install.md`, windows-backup `docs/operations/desktop-backup.md`, activate-cloud
`docs/operations/cloud-mirror.md`, cloud-to-desktop `docs/operations/cloud-to-desktop.md`.

## Appendix A. The edition stub (copy verbatim only when edition is not on your branch)

```ts
// STUB(contract): replaced by edition at merge.
import { config } from '../../config.js';
import type { Conn } from '../../db/index.js';
export type Edition = 'cloud' | 'desktop';
export type ClinicMode = 'standalone' | 'primary' | 'mirror' | 'cloud';
let mode: ClinicMode | null = null;
export const edition = (): Edition => ((config as { edition?: Edition }).edition ?? (process.env.EDITION === 'desktop' ? 'desktop' : 'cloud'));
export const isDesktop = () => edition() === 'desktop';
export const clinicMode = (): ClinicMode => mode ?? (isDesktop() ? 'standalone' : 'cloud');
export const isPrimary = () => clinicMode() === 'primary';
export const isMirror = () => clinicMode() === 'mirror';
export const isWriter = () => !isMirror();
export const syncsData = () => isPrimary() || isMirror();
export async function loadDeployment(): Promise<ClinicMode> { return clinicMode(); }
export function startDeploymentRefresh(): () => void { return () => {}; }
export async function setClinicMode(m: ClinicMode, _conn?: Conn): Promise<void> { mode = m; }
export const serverId = () => 'stub-server-id';
export interface SyncLink { role: 'primary' | 'mirror'; linkId: string; peerUrl: string | null; state: 'pairing' | 'snapshot' | 'live' | 'paused' | 'off'; pairedAt: Date | null; lastError: string | null }
let link: (SyncLink & { secret?: string | null }) | null = null;
export async function syncLink(_conn?: Conn): Promise<SyncLink | null> { return link; }
export async function syncSecret(linkId: string): Promise<string | null> { return link && link.linkId === linkId && link.state !== 'off' ? (link.secret ?? null) : null; }
export async function saveSyncLink(l: Partial<SyncLink> & { secret?: string | null; pairingCodeHash?: string | null; pairingExpiresAt?: Date | null }, _conn?: Conn): Promise<void> { link = { ...(link ?? { role: 'primary', linkId: '', peerUrl: null, state: 'off', pairedAt: null, lastError: null }), ...l } as SyncLink & { secret?: string | null }; }
export type ClinicHosting = 'here' | 'hold' | 'moved';
export async function clinicHosting(_clinicId: number): Promise<{ state: ClinicHosting; movedToUrl: string | null }> { return { state: 'here', movedToUrl: null }; }
export async function setClinicHosting(_clinicId: number, _state: ClinicHosting, _fields?: Record<string, unknown>, _conn?: Conn): Promise<void> {}
export const publicUrl = () => config.appUrl;
```
