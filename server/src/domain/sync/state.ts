/**
 * The one `sync_state` row and what is read from it (decisions/0362, contract §6.4).
 *
 * Responsible for: reading and updating row 1 on either side, the schema name both sides compare, and the
 * "changes" part of the sync status (pending rows, lag, failures) for `cli sync:status`; edition's
 * `syncStatus()` reads the same columns with its own SQL (contract §4.4).
 * Guarantees: the row always exists after migration 0312; the status never carries change contents.
 * Never: write `sync_log` or any captured table.
 */
import { sql } from 'kysely';
import { db, type Conn } from '../../db/index.js';
import type { SyncState } from '../../db/schema.js';
import { isMirror, isPrimary } from '../edition/edition.js';

/** Row 1 of `sync_state`, with the seq columns as numbers. */
export async function readSyncState(conn: Conn = db()): Promise<SyncState> {
    const row = await conn.selectFrom('sync_state').selectAll().where('id', '=', 1).executeTakeFirstOrThrow();
    return { ...row, pushed_through: Number(row.pushed_through), applied_through: Number(row.applied_through), failures: Number(row.failures) };
}

/** Writes the given columns of row 1. */
export async function updateSyncState(fields: Partial<Omit<SyncState, 'id'>>, conn: Conn = db()): Promise<void> {
    await conn.updateTable('sync_state').set(fields).where('id', '=', 1).execute();
}

/**
 * The name of this database's last applied migration (e.g. `0312_sync_push`). Migration names sort in order, so
 * comparing two servers' names tells which schema is behind.
 */
export async function schemaName(conn: Conn = db()): Promise<string> {
    const r = await sql<{ name: string | null }>`SELECT MAX(name) AS name FROM app_migrations`.execute(conn);
    return r.rows[0]?.name ?? '';
}

/** The "changes" part of the sync status, as contract §4.4 shapes it. */
export interface ChangesStatus {
    pushedThrough: number;
    appliedThrough: number;
    pendingRows: number;
    lastSuccessAt: string | null;
    /** Primary: age of the oldest unsent change (0 when none). Mirror: time since the last change that arrived. */
    lagSeconds: number | null;
    failures: number;
    lastError: string | null;
}

/** The changes part of the status on a primary or a mirror; null on a server that does not sync. */
export async function changesStatus(now = new Date(), conn: Conn = db()): Promise<ChangesStatus | null> {
    if (!isPrimary() && !isMirror()) return null;
    const s = await readSyncState(conn);
    const base = { pushedThrough: s.pushed_through, appliedThrough: s.applied_through, lastSuccessAt: s.last_success_at?.toISOString() ?? null, failures: s.failures, lastError: s.last_error };
    if (isMirror()) {
        // The mirror only knows its own side: how long ago the last change it holds was made on the primary.
        const lag = s.last_change_at ? Math.max(0, Math.round((now.getTime() - s.last_change_at.getTime()) / 1000)) : null;
        return { ...base, pendingRows: 0, lagSeconds: lag };
    }
    const r = await sql<{ n: number; oldest: Date | null }>`SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM sync_log WHERE seq > ${s.pushed_through}`.execute(conn);
    const oldest = r.rows[0]?.oldest ?? null;
    return { ...base, pendingRows: Number(r.rows[0]?.n ?? 0), lagSeconds: oldest ? Math.max(0, Math.round((now.getTime() - new Date(oldest).getTime()) / 1000)) : 0 };
}
