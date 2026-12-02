/**
 * Rotating the key that seals patient fields without changing APP_KEY (phase 11.10, decisions/0125).
 *
 * Responsible for: making a new random data key (wrapped with APP_KEY's wrapping key, stored in
 * `data_keys`), loading every key into this process for lib/crypto.ts, and re-sealing old values
 * with the current key when the operator asks.
 * Rules: a key becomes current only ACTIVATION_MS after it is made, and every process reloads the
 * list every RELOAD_MS, so the web server and the worker know a key before either seals with it;
 * keys are never deleted, so every value stays readable; re-sealing changes a value only when it
 * still holds what was read (a value edited meanwhile is left for the next run).
 * Never: change APP_KEY, delete a data key, print a key, or touch files (sealed files keep
 * APP_KEY's file key; decisions/0125) or the blind indexes (they must stay comparable).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { currentDataKey, keyIdOf, open, seal, unwrapDataKey, useDataKeys, wrapDataKey } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { isMirror } from '../edition/edition.js';

/** A new key waits this long before it seals, longer than one reload by every process. */
export const ACTIVATION_MS = 5 * 60_000;
const RELOAD_MS = 60_000;
const BATCH = 200;

/**
 * Load every data key into this process and pick the current one: the newest already active.
 * Returns the current key's id, or null while none is active (APP_KEY's own key seals).
 * Throws when a key cannot be unwrapped, that is APP_KEY is not the one the keys were made with.
 */
export async function loadDataKeys(now = new Date()): Promise<string | null> {
    const rows = await db().selectFrom('data_keys').select(['id', 'wrapped', 'active_from']).orderBy('active_from').orderBy('id').execute();
    const byId = new Map(rows.map((r) => [r.id, unwrapDataKey(r.wrapped)] as const));
    const current = rows.filter((r) => r.active_from <= now).at(-1)?.id ?? null;
    useDataKeys(byId, current);
    return current;
}

/**
 * Load the keys now and again every minute, for a long-running process (web server, worker).
 * Returns a function that stops the reloads. A failed reload keeps the keys already loaded.
 */
export async function startDataKeys(): Promise<() => void> {
    await loadDataKeys();
    const timer = setInterval(() => {
        loadDataKeys().catch((e) => logger.error({ err: e instanceof Error ? e.message : e }, 'data keys not reloaded'));
    }, RELOAD_MS);
    timer.unref();
    return () => clearInterval(timer);
}

/** Make a new data key, current from `activeFrom`. Side effect: one `data_keys` row. */
export async function rotateDataKey(now = new Date()): Promise<{ id: string; activeFrom: Date }> {
    const id = randomBytes(6).toString('hex');
    const activeFrom = new Date(now.getTime() + ACTIVATION_MS);
    await db().insertInto('data_keys').values({ id, wrapped: wrapDataKey(randomBytes(32)), created_at: now, active_from: activeFrom }).execute();
    return { id, activeFrom };
}

/** One text column that may hold sealed values, in a table with a one-column primary key. */
interface Column {
    table: string;
    column: string;
    key: string;
}

/**
 * Every text column of this database's tables with a one-column primary key. Found from the schema
 * instead of a list, so a sealed column added later is never missed (decisions/0125).
 * Every information_schema read names DATABASE() itself, and the one-column keys come from one grouped
 * read: MariaDB evaluated the former per-row subquery by opening every table of every database on the
 * server (18 s with two dozen databases, decisions/0310), the same answer now in milliseconds.
 */
async function textColumns(): Promise<Column[]> {
    const { rows } = await sql<{ table_name: string; column_name: string; key_name: string }>`
        SELECT c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name, k.COLUMN_NAME AS key_name
        FROM information_schema.COLUMNS c
        JOIN information_schema.KEY_COLUMN_USAGE k
          ON k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = c.TABLE_NAME AND k.CONSTRAINT_NAME = 'PRIMARY'
        JOIN (SELECT TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
              WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'PRIMARY'
              GROUP BY TABLE_NAME HAVING COUNT(*) = 1) p
          ON p.TABLE_NAME = c.TABLE_NAME
        WHERE c.TABLE_SCHEMA = DATABASE()
          AND c.DATA_TYPE IN ('varchar', 'text', 'mediumtext', 'longtext')
          AND c.TABLE_NAME <> 'data_keys'
        ORDER BY c.TABLE_NAME, c.COLUMN_NAME`.execute(db());
    return rows.filter((r) => r.column_name !== r.key_name).map((r) => ({ table: r.table_name, column: r.column_name, key: r.key_name }));
}

/** What a re-seal run did: values moved to the current key, and values it could not open. */
export interface ResealResult {
    key: string;
    resealed: number;
    skipped: number;
    byColumn: Record<string, number>;
}

/**
 * Re-seal every value not sealed with the current data key. Text that only looks sealed (a note
 * starting with «v1:») does not open and is counted in `skipped`, never changed.
 * Throws when no data key is current yet (run `key:rotate-data` and wait ACTIVATION_MS), and on a
 * cloud mirror: its raw UPDATEs pass the mirror's write plugin, and the clinic server re-seals and syncs
 * the result itself (decisions/0364).
 */
export async function resealData(): Promise<ResealResult> {
    if (isMirror()) throw new Error('This server is a cloud mirror: re-seal on the clinic server.');
    const key = currentDataKey();
    if (!key) throw new Error('No data key is current yet: run key:rotate-data, then wait five minutes.');
    const result: ResealResult = { key, resealed: 0, skipped: 0, byColumn: {} };
    for (const col of await textColumns()) {
        const n = await resealColumn(col, key, result);
        if (n) result.byColumn[`${col.table}.${col.column}`] = n;
        result.resealed += n;
    }
    return result;
}

async function resealColumn(col: Column, key: string, result: ResealResult): Promise<number> {
    const t = sql.table(col.table);
    const c = sql.ref(col.column);
    const k = sql.ref(col.key);
    const current = `v2:${key}:%`;
    let done = 0;
    let after: string | number | null = null;
    for (;;) {
        const { rows }: { rows: { id: string | number; v: string }[] } = await sql<{ id: string | number; v: string }>`
            SELECT ${k} AS id, ${c} AS v FROM ${t}
            WHERE (${c} LIKE 'v1:%' OR (${c} LIKE 'v2:%' AND ${c} NOT LIKE ${current}))
              ${after === null ? sql`` : sql`AND ${k} > ${after}`}
            ORDER BY ${k} LIMIT ${BATCH}`.execute(db());
        if (!rows.length) return done;
        for (const r of rows) {
            const fresh = resealed(r.v);
            if (fresh === null) {
                result.skipped++;
                continue;
            }
            const u = await sql`UPDATE ${t} SET ${c} = ${fresh} WHERE ${k} = ${r.id} AND ${c} = ${r.v}`.execute(db());
            done += Number(u.numAffectedRows ?? 0);
        }
        after = rows.at(-1)!.id;
    }
}

/** The value sealed again with the current key, or null when it does not open. */
function resealed(stored: string): string | null {
    if (!keyIdOf(stored)) return null;
    try {
        return seal(open(stored));
    } catch {
        return null;
    }
}
