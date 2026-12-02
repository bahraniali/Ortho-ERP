/**
 * The clinic server's first full copy to its new cloud mirror (desktop edition, decisions/0366; contract §11.2),
 * the first step of the sync loop while the link is in state `snapshot`.
 *
 * Responsible for: telling the mirror to begin, sending every captured table in pages, ending, and then handing
 * over to continuous sync (the change push's checkpoint set to the copy's start, every stored file queued, the
 * link `live`). Progress lives in `sync_snapshot` (one row) for the settings page.
 * Rules: rows are read with the capture triggers' own encoding (`jsonObject` of capture.ts), so a copied row is
 * exactly what a captured change would carry; tables in name order, each paged by its primary key (keyset), so a
 * copy cut off by a restart or a network failure resumes with the next row, never from the start. A page is at
 * most SYNC_BATCH_ROWS rows and about 4 MB of JSON (the mirror reads at most 8 MB). Changes made while the copy
 * runs are in `sync_log` after `start_seq` and are replayed afterwards (REPLACE and DELETE are idempotent). A
 * failure is recorded (page and link) and the same page is tried again next round; nothing is skipped.
 * Never: run on anything but a primary whose link is in `snapshot`; send an excluded table; decrypt anything.
 */
import { sql } from 'kysely';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import type { SyncSnapshot } from '../../db/schema.js';
import { logger } from '../../lib/logger.js';
import { isPrimary, saveSyncLink, syncLink, syncSecret } from '../edition/edition.js';
import { ident, jsonObject, tableShapes, type TableShape } from './capture.js';
import { enqueueAllFiles } from './files.js';
import { syncFetch } from './signature.js';
import { schemaName, updateSyncState } from './state.js';

/** A page's JSON stays well under the mirror's 8 MB body limit. */
const PAGE_BYTES = 4 * 1024 * 1024;
/** One round's time: the loop's other steps (and the next round) must not wait long. */
const DEFAULT_BUDGET_MS = 20_000;
const BINARY_TYPES = new Set(['tinyblob', 'blob', 'mediumblob', 'longblob', 'binary', 'varbinary']);

type Snapshot = Omit<SyncSnapshot, 'start_seq' | 'tables_done' | 'tables_total' | 'rows_sent'> & { start_seq: number; tables_done: number; tables_total: number; rows_sent: number };
type Row = Record<string, unknown>;
interface Mirror {
    baseUrl: string;
    linkId: string;
    secret: string;
}

/** A call the mirror refused or could not take; its message is shown on the settings page (Persian). */
class SnapshotFailure extends Error {}

/** Row 1 of `sync_snapshot`, counts as numbers. */
export async function readSnapshot(): Promise<Snapshot> {
    const r = await db().selectFrom('sync_snapshot').selectAll().where('id', '=', 1).executeTakeFirstOrThrow();
    return { ...r, start_seq: Number(r.start_seq), tables_done: Number(r.tables_done), tables_total: Number(r.tables_total), rows_sent: Number(r.rows_sent) };
}

/** Writes the given columns of row 1. */
export async function updateSnapshot(fields: Partial<Omit<Snapshot, 'id'>>, conn = db()): Promise<void> {
    await conn.updateTable('sync_snapshot').set(fields).where('id', '=', 1).execute();
}

/**
 * One round of the copy (sync loop step, contract §7): begins when the copy is new, then sends pages until
 * `budgetMs` has passed, and finishes after the last table. Returns how many rows were sent this round.
 * Never throws for a mirror or network problem: it records `last_error` on the copy and the link (logged) and
 * leaves the same page for the next round.
 * Side effects: on finish `sync_state.pushed_through = start_seq`, every stored file queued, the link `live`.
 */
export async function runSnapshotStep(budgetMs = DEFAULT_BUDGET_MS, now = new Date()): Promise<number> {
    const mirror = await mirrorInSnapshot();
    if (!mirror) return 0;
    const deadline = Date.now() + budgetMs;
    let snap = await readSnapshot();
    let sent = 0;
    try {
        const shapes = await tableShapes(db());
        if (snap.phase === 'idle') snap = await begin(mirror, snap, shapes, now);
        // Done but the link not yet live: a crash came between the finishing steps; repeat them.
        if (snap.phase === 'done') await finish(mirror, snap, now);
        while (snap.phase === 'tables' && Date.now() < deadline) {
            const shape = currentTable(shapes, snap.table_name);
            if (!shape) {
                snap = await finish(mirror, snap, now);
                break;
            }
            const page = await sendPage(mirror, shape, shape.table === snap.table_name ? snap.after_pk : null, snap);
            sent += page.rows;
            snap = page.snapshot;
        }
    } catch (e) {
        const message = e instanceof SnapshotFailure ? e.message : 'خطای سرور مطب در ارسال نسخهٔ اولیه';
        if (!(e instanceof SnapshotFailure)) logger.error({ err: e }, 'cloud snapshot step failed');
        else logger.warn({ error: message }, 'cloud snapshot step failed');
        await updateSnapshot({ last_error: message.slice(0, 500) });
        await saveSyncLink({ lastError: message });
    }
    return sent;
}

/** The mirror to copy to, when this server is a primary whose link is in `snapshot`. */
async function mirrorInSnapshot(): Promise<Mirror | null> {
    if (!isPrimary()) return null;
    const link = await syncLink();
    if (link?.state !== 'snapshot' || !link.peerUrl) return null;
    const secret = await syncSecret(link.linkId);
    return secret ? { baseUrl: link.peerUrl, linkId: link.linkId, secret } : null;
}

/** The mirror empties its tables; the copy starts with the first table. */
async function begin(mirror: Mirror, snap: Snapshot, shapes: TableShape[], now: Date): Promise<Snapshot> {
    await call(mirror, '/api/sync/v1/snapshot/begin', { schema: await schemaName(), start_seq: snap.start_seq });
    const fields = { phase: 'tables', table_name: shapes[0]?.table ?? null, after_pk: null, tables_done: 0, tables_total: shapes.length, rows_sent: 0, started_at: snap.started_at ?? now, last_error: null };
    await updateSnapshot(fields);
    return { ...snap, ...fields };
}

/**
 * The table the copy is on: the one named, or (when a migration dropped it meanwhile) the next one by name;
 * undefined after the last table.
 */
function currentTable(shapes: TableShape[], name: string | null): TableShape | undefined {
    return name === null ? undefined : shapes.find((s) => s.table >= name);
}

/** Sends the next page of `shape` after `afterPk`; moves to the next table when the page is the last one. */
async function sendPage(mirror: Mirror, shape: TableShape, afterPk: string | null, snap: Snapshot): Promise<{ rows: number; snapshot: Snapshot }> {
    const limit = config.sync.batchRows;
    const rows = await readRows(shape, afterPk ? (JSON.parse(afterPk) as Row) : null, limit);
    let sent = 0;
    let next: Snapshot = { ...snap, table_name: shape.table, after_pk: afterPk };
    for (const chunk of bySize(rows)) {
        await call(mirror, '/api/sync/v1/snapshot/rows', { table: shape.table, rows: chunk });
        sent += chunk.length;
        const fields = { table_name: shape.table, after_pk: JSON.stringify(keyOf(shape, chunk[chunk.length - 1])), rows_sent: next.rows_sent + chunk.length, last_error: null };
        await updateSnapshot(fields);
        next = { ...next, ...fields };
    }
    if (rows.length < limit) {
        const shapes = await tableShapes(db());
        const index = shapes.findIndex((s) => s.table === shape.table);
        const fields = { table_name: shapes[index + 1]?.table ?? null, after_pk: null, tables_done: index + 1 };
        await updateSnapshot(fields);
        next = { ...next, ...fields };
    }
    return { rows: sent, snapshot: next };
}

/** The columns that order and resume a table: its primary key, or every stored column when it has none. */
function keyColumns(shape: TableShape): string[] {
    return shape.primaryKey.length ? shape.primaryKey : shape.columns.map((c) => c.name);
}

function keyOf(shape: TableShape, row: Row): Row {
    return Object.fromEntries(keyColumns(shape).map((k) => [k, row[k]]));
}

/**
 * Up to `limit` rows of the table after `after` (a key as encoded in the rows), in key order, each encoded as
 * the capture triggers encode NEW. Table and column names come from information_schema.
 */
async function readRows(shape: TableShape, after: Row | null, limit: number): Promise<Row[]> {
    const keys = keyColumns(shape);
    const typeOf = new Map(shape.columns.map((c) => [c.name, c.type]));
    const column = (k: string) => sql.raw(`t.${ident(k)}`);
    const value = (k: string) => (BINARY_TYPES.has(typeOf.get(k) ?? '') ? sql`FROM_BASE64(${after![k]})` : sql`${after![k]}`);
    const where = after
        ? keys.length === 1
            ? sql`WHERE ${column(keys[0])} > ${value(keys[0])}`
            : sql`WHERE (${sql.join(keys.map(column))}) > (${sql.join(keys.map(value))})`
        : sql``;
    const r = await sql<{ r: string | Row }>`
        SELECT ${sql.raw(jsonObject('t', shape.columns))} AS r FROM ${sql.id(shape.table)} AS t
        ${where} ORDER BY ${sql.join(keys.map(column))} LIMIT ${limit}`.execute(db());
    return r.rows.map((x) => (typeof x.r === 'string' ? (JSON.parse(x.r) as Row) : x.r));
}

/** Splits rows into chunks of at most PAGE_BYTES of JSON (a single larger row goes alone). */
function bySize(rows: Row[]): Row[][] {
    const chunks: Row[][] = [];
    let chunk: Row[] = [];
    let bytes = 0;
    for (const row of rows) {
        const size = Buffer.byteLength(JSON.stringify(row));
        if (chunk.length && bytes + size > PAGE_BYTES) {
            chunks.push(chunk);
            chunk = [];
            bytes = 0;
        }
        chunk.push(row);
        bytes += size;
    }
    if (chunk.length) chunks.push(chunk);
    return chunks;
}

/**
 * After the last table: the mirror records the start seq, the change push resumes after it, every stored file is
 * queued and the link goes live. Every step can run again (a crash between them repeats them harmlessly).
 */
async function finish(mirror: Mirror, snap: Snapshot, now: Date): Promise<Snapshot> {
    await call(mirror, '/api/sync/v1/snapshot/end', { start_seq: snap.start_seq });
    await updateSyncState({ pushed_through: snap.start_seq, failures: 0, last_error: null, next_attempt_at: null });
    await enqueueAllFiles();
    const fields = { phase: 'done', table_name: null, after_pk: null, tables_done: snap.tables_total, finished_at: snap.finished_at ?? now, last_error: null };
    await updateSnapshot(fields);
    await saveSyncLink({ state: 'live', lastError: null });
    return { ...snap, ...fields };
}

/** A signed POST to the mirror; anything but 200 becomes a `SnapshotFailure` with a Persian message. */
async function call(mirror: Mirror, path: string, body: object): Promise<void> {
    let res: Awaited<ReturnType<typeof syncFetch>>;
    try {
        res = await syncFetch(mirror, 'POST', path, body);
    } catch {
        throw new SnapshotFailure('نسخهٔ ابری در دسترس نیست؛ دوباره تلاش می‌شود.');
    }
    if (res.status === 200) return;
    let code = String(res.status);
    try {
        code = res.json<{ error?: string }>().error ?? code;
    } catch {
        // Not JSON (a proxy's error page): the status is enough.
    }
    throw new SnapshotFailure(code === 'schema_behind' ? 'نسخهٔ برنامه روی نسخهٔ ابری قدیمی‌تر از سرور مطب است؛ اول نسخهٔ ابری به‌روز شود.' : `نسخهٔ ابری درخواست را نپذیرفت (${code}).`);
}
