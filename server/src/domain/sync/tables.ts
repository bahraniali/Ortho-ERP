/**
 * Which tables the desktop edition's sync carries from the clinic server to its cloud mirror (decisions/0361,
 * contract §5).
 *
 * Responsible for: the exclusion list and the list of captured tables, read from the live schema.
 * Rules: every base table is captured unless it is named in SYNC_EXCLUDED_TABLES, so a table a future migration
 * adds is synced by default (test/syncCapture.test.ts fails when a table is neither captured nor excluded, or an
 * excluded name does not exist). Excluded are only rows that belong to this one server: sessions, one-time codes,
 * nonces, heartbeats, the migration ledger, the server's own deployment and sync bookkeeping, Core's settings for
 * this server, and local backups and outboxes.
 * Never: exclude a table because it is large or busy; the mirror would silently lack it. `users`, `clinics`,
 * `data_keys` (the mirror opens sealed fields with the same APP_KEY), `letter_codes`, `core_cache` and
 * `sync_command_results` are captured on purpose.
 */
import { sql } from 'kysely';
import { db, type Conn } from '../../db/index.js';

/** Tables whose rows belong to this server only and never reach the mirror (contract §5, exactly). */
export const SYNC_EXCLUDED_TABLES: ReadonlySet<string> = new Set([
    'app_migrations', // each server runs the same migrations itself
    'web_sessions', // a session is valid on the server that made it
    'otp_codes', // one-time codes are checked where they were sent
    'login_links', // break-glass links are made on the server they open
    'smile_nonces', // replay protection of this server's signed endpoint
    'space_signatures', // the same for Ortho Space's signed calls (migration 0224)
    'system_heartbeats', // this server's worker and agent
    'core_settings', // Core's settings for this server
    'public_update_state', // the newest public version this server has seen (decisions/0376)
    'import_batches', // an import's scratch; the imported rows themselves are captured
    'deployment', // this server's mode and id
    'sync_link', // this server's side of the link
    'clinic_hosting', // the multi-clinic cloud's own record
    'sync_log', // the capture itself
    'sync_state',
    'sync_nonces',
    'sync_file_queue',
    'sync_commands', // commands travel mirror → clinic over their own route
    'sync_snapshot',
    'offline_verifiers', // offline sign-in works on the clinic server only
    'core_outbox', // calls to Core queued by this server
    'desktop_backup_config', // this server's backup folder
    'desktop_backup_runs',
]);

/** Every base table of the connected database that is not excluded, sorted by name. */
export async function capturedTables(conn: Conn = db()): Promise<string[]> {
    const r = await sql<{ t: string }>`
        SELECT table_name AS t FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`.execute(conn);
    return r.rows
        .map((x) => x.t)
        .filter((t) => !SYNC_EXCLUDED_TABLES.has(t))
        .sort();
}
