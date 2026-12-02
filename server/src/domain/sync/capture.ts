/**
 * Row change capture on the clinic server (decisions/0361, contract §5): MariaDB triggers that write every
 * inserted, updated and deleted row of every captured table into `sync_log`, which the sync push sends to the mirror.
 *
 * Responsible for: making the three AFTER triggers of each captured table from information_schema (so their column
 * lists always match the schema), removing them, and reading the last captured seq.
 * Rules: a trigger writes in the writer's own statement and transaction, so a change is logged exactly when it
 * commits and a rollback leaves nothing. Triggers exist only while the clinic mode is `primary`
 * (`matchCaptureToMode`): no cost on standalone, cloud and mirror servers, and a mirror never captures what it
 * applies. They are dropped before pending migrations run, so a migration's own data changes are not captured (the
 * mirror runs the same migration itself), and made again afterwards with the new columns. Row encoding: JSON_OBJECT
 * of every stored column of NEW; BLOB/BINARY as base64; every text column (JSON ones included) as a string; dates as
 * MariaDB prints them in the session's UTC; generated columns are left out (the receiver computes them and cannot
 * write them). A primary key change is logged as a delete of OLD then an insert of NEW.
 * Never: capture rows a foreign key cascade changes (MariaDB fires no trigger for them: the mirror's own foreign
 * keys must cascade when it applies the parent's delete), touch a trigger whose name does not start with `sync_`,
 * or write anything but `sync_log`.
 */
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { db, type Conn, type Db } from '../../db/index.js';
import { migrationEntries, ranMigrations } from '../../db/migrator.js';
import { isPrimary } from '../edition/edition.js';
import { capturedTables } from './tables.js';

/** The trigger's event: insert, update or delete. */
export type CaptureEvent = 'i' | 'u' | 'd';

const MAX_IDENTIFIER = 64;
const BASE64_TYPES = new Set(['tinyblob', 'blob', 'mediumblob', 'longblob', 'binary', 'varbinary']);
const STRING_TYPES = new Set(['char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext', 'enum', 'set']);

/** A stored column of a captured table and its data type (lower case). */
export interface Column {
    name: string;
    type: string;
}

/** A captured table's stored columns (in table order) and primary key; exported for the snapshot (decisions/0366). */
export interface TableShape {
    table: string;
    columns: Column[];
    primaryKey: string[];
}

/**
 * The name of a capture trigger: `sync_<table>_<event>`, or, when that is over MariaDB's 64 characters,
 * `sync_` + the first 40 characters + `_` + 8 hex of sha1(table) + `_<event>` (contract §5).
 */
export function triggerName(table: string, event: CaptureEvent): string {
    const plain = `sync_${table}_${event}`;
    if (plain.length <= MAX_IDENTIFIER) return plain;
    const hash = createHash('sha1').update(table).digest('hex').slice(0, 8);
    return `sync_${table.slice(0, 40)}_${hash}_${event}`;
}

/** Names of the capture triggers that exist in the connected database, sorted. */
export async function captureTriggerNames(conn: Conn = db()): Promise<string[]> {
    const r = await sql<{ n: string }>`
        SELECT trigger_name AS n FROM information_schema.triggers
        WHERE trigger_schema = DATABASE() AND trigger_name LIKE 'sync\\_%'`.execute(conn);
    return r.rows.map((x) => x.n).sort();
}

/**
 * (Re)create the insert, update and delete triggers of every captured table, then drop capture triggers that no
 * longer belong to one (a table dropped, renamed or excluded). Each trigger is replaced in place
 * (CREATE OR REPLACE), so a running server never has a moment without capture.
 * Returns the number of tables captured. Throws when the database user lacks the TRIGGER privilege (or SUPER while
 * binary logging is on). Side effect: changes the schema's triggers.
 */
export async function ensureCaptureTriggers(conn: Conn = db()): Promise<{ tables: number }> {
    const shapes = await tableShapes(conn);
    const wanted = new Set<string>();
    for (const shape of shapes) {
        for (const [event, ddl] of triggerDefinitions(shape)) {
            await sql.raw(ddl).execute(conn);
            wanted.add(triggerName(shape.table, event));
        }
    }
    for (const name of await captureTriggerNames(conn)) {
        if (!wanted.has(name)) await dropTrigger(name, conn);
    }
    return { tables: shapes.length };
}

/** Drop every capture trigger (names `sync_%`). Returns how many were dropped. Side effect: capture stops. */
export async function dropCaptureTriggers(conn: Conn = db()): Promise<number> {
    const names = await captureTriggerNames(conn);
    for (const name of names) await dropTrigger(name, conn);
    return names.length;
}

/**
 * Drop the capture triggers only when a migration is pending, before it runs: its data changes must not be captured
 * and its new columns need new triggers. With nothing to migrate the triggers stay, so another process writing
 * during a restart is not missed. Returns how many triggers were dropped.
 */
export async function dropCaptureBeforeMigrations(conn: Db = db()): Promise<number> {
    const ran = new Set(await ranMigrations(conn));
    const pending = migrationEntries().some((m) => !ran.has(m.name));
    return pending ? dropCaptureTriggers(conn) : 0;
}

/**
 * Make the triggers match the clinic mode, after migrations and `loadDeployment()`: present on a primary, absent
 * everywhere else (this also heals a server whose mode changed while its triggers were being made or dropped).
 * Returns the number of tables captured (0 when not primary).
 */
export async function matchCaptureToMode(conn: Conn = db()): Promise<{ tables: number }> {
    if (isPrimary()) return ensureCaptureTriggers(conn);
    await dropCaptureTriggers(conn);
    return { tables: 0 };
}

/** The highest seq in `sync_log`, or 0 when it is empty. */
export async function currentSeq(conn: Conn = db()): Promise<number> {
    const r = await sql<{ s: number | string | null }>`SELECT MAX(seq) AS s FROM sync_log`.execute(conn);
    return Number(r.rows[0]?.s ?? 0);
}

async function dropTrigger(name: string, conn: Conn): Promise<void> {
    await sql`DROP TRIGGER IF EXISTS ${sql.id(name)}`.execute(conn);
}

/**
 * Columns (stored only, in table order) and primary key of every captured table. activate-cloud's snapshot reads
 * rows with the same shapes, so a copied row looks exactly like a captured one (decisions/0366).
 */
export async function tableShapes(conn: Conn): Promise<TableShape[]> {
    const tables = await capturedTables(conn);
    if (!tables.length) return [];
    const columns = await sql<{ t: string; c: string; type: string; extra: string }>`
        SELECT table_name AS t, column_name AS c, data_type AS type, extra
        FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name IN (${sql.join(tables)})
        ORDER BY table_name, ordinal_position`.execute(conn);
    const keys = await sql<{ t: string; c: string }>`
        SELECT table_name AS t, column_name AS c FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND index_name = 'PRIMARY' AND table_name IN (${sql.join(tables)})
        ORDER BY table_name, seq_in_index`.execute(conn);
    return tables.map((table) => ({
        table,
        columns: columns.rows.filter((r) => r.t === table && !/GENERATED/i.test(r.extra)).map((r) => ({ name: r.c, type: r.type.toLowerCase() })),
        primaryKey: keys.rows.filter((r) => r.t === table).map((r) => r.c),
    }));
}

/**
 * The CREATE OR REPLACE TRIGGER statements of one table. A table without a primary key is keyed by all its stored
 * columns (none exists today; the delete must still name the row).
 */
function triggerDefinitions(shape: TableShape): Array<[CaptureEvent, string]> {
    const { table, columns } = shape;
    const keyColumns = shape.primaryKey.length ? columns.filter((c) => shape.primaryKey.includes(c.name)) : columns;
    const log = (op: 'insert' | 'update' | 'delete', ref: 'NEW' | 'OLD') =>
        `INSERT INTO sync_log (table_name, pk, op, row_data) VALUES (${literal(table)}, ${jsonObject(ref, keyColumns)}, '${op}', ${op === 'delete' ? 'NULL' : jsonObject(ref, columns)})`;
    const head = (event: CaptureEvent, when: string) => `CREATE OR REPLACE TRIGGER ${ident(triggerName(table, event))} AFTER ${when} ON ${ident(table)} FOR EACH ROW`;
    const keyUnchanged = keyColumns.map((c) => `OLD.${ident(c.name)} <=> NEW.${ident(c.name)}`).join(' AND ');
    return [
        ['i', `${head('i', 'INSERT')} ${log('insert', 'NEW')}`],
        ['u', `${head('u', 'UPDATE')} BEGIN IF ${keyUnchanged} THEN ${log('update', 'NEW')}; ELSE ${log('delete', 'OLD')}; ${log('insert', 'NEW')}; END IF; END`],
        ['d', `${head('d', 'DELETE')} ${log('delete', 'OLD')}`],
    ];
}

/**
 * The SQL `JSON_OBJECT(...)` of `columns` read from `ref` (NEW or OLD in a trigger, a table alias in the snapshot's
 * SELECT), encoded as contract §5 says.
 */
export function jsonObject(ref: string, columns: Column[]): string {
    return `JSON_OBJECT(${columns.map((c) => `${literal(c.name)}, ${encoded(`${ref}.${ident(c.name)}`, c.type)}`).join(', ')})`;
}

/** How one column goes into JSON (contract §5): bytes as base64, every text column (JSON ones included) as a string. */
function encoded(expr: string, type: string): string {
    // TO_BASE64 breaks lines every 76 characters; the receiver gets one plain base64 string. CHAR(10), not '\n',
    // so the trigger does not depend on the creating session's NO_BACKSLASH_ESCAPES.
    if (BASE64_TYPES.has(type)) return `REPLACE(TO_BASE64(${expr}), CHAR(10 USING ascii), '')`;
    // CONCAT turns the value into a plain string: JSON_OBJECT nests any text column that has a json_valid check
    // (JSON is LONGTEXT today, but a MEDIUMTEXT or VARCHAR with that check nests too, measured 2026-11-07).
    if (STRING_TYPES.has(type)) return `CONCAT(${expr})`;
    return expr;
}

/** A quoted SQL identifier. */
export function ident(name: string): string {
    return '`' + name.replace(/`/g, '``') + '`';
}

function literal(text: string): string {
    return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}
