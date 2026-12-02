/**
 * The cloud mirror's side of the first full copy (desktop edition, decisions/0366; contract §11.2): the clinic
 * server begins (the mirror empties every captured table), sends each table's rows in pages, and ends (the mirror
 * records the `sync_log` seq the copy started at, so the change push carries on from there).
 *
 * Rules: rows are written through `applyChanges` as REPLACE with foreign key checks off, so pages arrive in any
 * table order and a resent page changes nothing; only captured tables are written (a peer can never reach this
 * mirror's link, sessions or other server-local tables); a primary whose schema is ahead is refused like the
 * change push.
 * Never: run a domain rule on the rows (the clinic server already did), or touch an excluded table.
 */
import { sql } from 'kysely';
import { db, type Db } from '../../db/index.js';
import { parse, z } from '../../lib/validate.js';
import { saveSyncLink } from '../edition/edition.js';
import { applyChanges, SyncRefusal, withForeignKeysOff } from './apply.js';
import { schemaName, updateSyncState } from './state.js';
import { capturedTables } from './tables.js';

const seq = z.number().int().nonnegative();
const beginSchema = z.object({ schema: z.string().min(1).max(100), start_seq: seq });
const rowsSchema = z.object({ table: z.string().min(1).max(64), rows: z.array(z.record(z.unknown())).min(1) });
const endSchema = z.object({ start_seq: seq });

/**
 * Starts (or restarts) the copy: empties every captured table of this mirror in one transaction and resets its
 * checkpoint. Throws `SyncRefusal` 409 `schema_behind` when the clinic server's schema is newer.
 * Side effects: every captured row deleted; `sync_state.applied_through` 0; the link in state `snapshot`.
 */
export async function beginSnapshot(input: unknown, conn: Db = db()): Promise<{ ok: true }> {
    const request = parse(beginSchema, input);
    const mirrorSchema = await schemaName(conn);
    if (mirrorSchema < request.schema) throw new SyncRefusal(409, { error: 'schema_behind', mirror_schema: mirrorSchema });
    const tables = await capturedTables(conn);
    await withForeignKeysOff(async (tx) => {
        for (const table of tables) await sql`DELETE FROM ${sql.id(table)}`.execute(tx);
        await updateSyncState({ applied_through: 0, last_change_at: null, failures: 0, last_error: null }, tx);
    }, conn);
    await saveSyncLink({ state: 'snapshot' }, conn);
    return { ok: true };
}

/**
 * Writes one page of one table's rows (each row encoded as a captured row, contract §5).
 * Throws `SyncRefusal` 422 `unknown_table` for a table this mirror does not capture, or what `applyChanges`
 * refuses (an unknown column); the page is then written not at all.
 */
export async function receiveSnapshotRows(input: unknown, conn: Db = db()): Promise<{ ok: true }> {
    const page = parse(rowsSchema, input);
    if (!(await capturedTables(conn)).includes(page.table)) throw new SyncRefusal(422, { error: 'unknown_table', table: page.table });
    await withForeignKeysOff((tx) => applyChanges(tx, page.rows.map((row) => ({ table: page.table, op: 'insert' as const, pk: {}, row }))), conn);
    return { ok: true };
}

/**
 * Ends the copy: the mirror holds everything up to `start_seq`, so the change push resumes after it.
 * Side effects: `sync_state.applied_through = start_seq`; the link `live`.
 */
export async function endSnapshot(input: unknown, conn: Db = db(), now = new Date()): Promise<{ ok: true }> {
    const request = parse(endSchema, input);
    await updateSyncState({ applied_through: request.start_seq, last_success_at: now, failures: 0, last_error: null }, conn);
    await saveSyncLink({ state: 'live' }, conn);
    return { ok: true };
}
