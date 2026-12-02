/**
 * Writing changes captured on the clinic server into another database (decisions/0362, contract §6.2): the
 * mirror's receive step, activate-cloud's snapshot and cloud-to-desktop's handover all go through here.
 *
 * Responsible for: turning each change into `REPLACE INTO` (insert and update) or `DELETE … WHERE <primary key>`,
 * decoding values by the target's own column types (base64 binaries back to bytes), and running a batch with
 * foreign key checks off.
 * Guarantees: changes are applied in the order given; applying the same change twice leaves the same row (REPLACE
 * and DELETE by key are idempotent); a table or column the target does not have stops the batch with a
 * `SyncRefusal` (422) instead of losing data silently.
 * Never: run any domain rule (the primary already checked every rule; this only copies its result), or build SQL
 * from names that were not first found in `information_schema` (table and column names come from the peer).
 */
import { sql } from 'kysely';
import { db, type Db, type Tx } from '../../db/index.js';

/** One captured change (contract §6.2). `row` is every column of the new row; null on delete. */
export interface Change {
    seq?: number;
    table: string;
    op: 'insert' | 'update' | 'delete';
    pk: Record<string, unknown>;
    row: Record<string, unknown> | null;
}

/** A refusal the sync endpoints answer as JSON with its status (e.g. 409 `{"error":"gap"}`). */
export class SyncRefusal extends Error {
    constructor(
        public readonly status: number,
        public readonly body: { error: string } & Record<string, unknown>,
    ) {
        super(body.error);
    }
}

/** MySQL data types whose values travel as base64 (contract §5). */
const BINARY_TYPES = new Set(['binary', 'varbinary', 'tinyblob', 'blob', 'mediumblob', 'longblob']);

/** One target table: column name → data type, and its primary key's columns. */
interface TableShape {
    types: Map<string, string>;
    primaryKey: string[];
}

/** The shape of one table in the current database, or null when it has no such table. */
async function shapeOf(tx: Tx, table: string): Promise<TableShape | null> {
    const r = await sql<{ name: string; type: string; role: string }>`
        SELECT column_name AS name, data_type AS type, column_key AS role FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ${table}`.execute(tx);
    if (!r.rows.length) return null;
    return { types: new Map(r.rows.map((c) => [c.name, c.type.toLowerCase()])), primaryKey: r.rows.filter((c) => c.role === 'PRI').map((c) => c.name) };
}

/** A value as the column takes it: base64 back to bytes for binaries, objects (a JSON column sent as JSON) as text. */
function decode(value: unknown, type: string): unknown {
    if (value === null || value === undefined) return null;
    if (BINARY_TYPES.has(type) && typeof value === 'string') return Buffer.from(value, 'base64');
    if (typeof value === 'object') return JSON.stringify(value);
    return value;
}

/** The names in `values`, each checked against the table's columns. */
function checkedColumns(table: string, columns: Map<string, string>, values: Record<string, unknown>): string[] {
    const names = Object.keys(values);
    const unknown = names.find((n) => !columns.has(n));
    if (unknown) throw new SyncRefusal(422, { error: 'unknown_column', table, column: unknown });
    if (!names.length) throw new SyncRefusal(422, { error: 'bad_batch', table });
    return names;
}

async function replaceRow(tx: Tx, table: string, shape: TableShape, row: Record<string, unknown>): Promise<void> {
    const columns = shape.types;
    const names = checkedColumns(table, columns, row);
    // A mirror ahead of the primary has extra columns: they are left out here and take their defaults.
    await sql`REPLACE INTO ${sql.id(table)} (${sql.join(names.map((n) => sql.id(n)))}) VALUES (${sql.join(names.map((n) => decode(row[n], columns.get(n)!)))})`.execute(tx);
}

async function deleteRow(tx: Tx, table: string, shape: TableShape, pk: Record<string, unknown>): Promise<void> {
    const columns = shape.types;
    const names = checkedColumns(table, columns, pk);
    // Exactly the whole primary key: a partial key would delete more than the one row the primary deleted.
    if (names.length !== shape.primaryKey.length || !shape.primaryKey.every((k) => names.includes(k))) throw new SyncRefusal(422, { error: 'bad_batch', table });
    const where = sql.join(
        names.map((n) => sql`${sql.id(n)} = ${decode(pk[n], columns.get(n)!)}`),
        sql` AND `,
    );
    await sql`DELETE FROM ${sql.id(table)} WHERE ${where}`.execute(tx);
}

/**
 * Applies `changes` in order inside `tx`. The caller owns the transaction and turns foreign key checks off
 * (`withForeignKeysOff`), since a child row may arrive before its parent and a REPLACE must not cascade.
 * Throws `SyncRefusal` 422 `unknown_table`, `unknown_column` or `bad_batch`; the caller's transaction then
 * rolls back, so a batch is applied whole or not at all.
 */
export async function applyChanges(tx: Tx, changes: Change[]): Promise<void> {
    const tables = new Map<string, TableShape>();
    for (const change of changes) {
        let shape = tables.get(change.table);
        if (!shape) {
            shape = (await shapeOf(tx, change.table)) ?? undefined;
            if (!shape) throw new SyncRefusal(422, { error: 'unknown_table', table: change.table });
            tables.set(change.table, shape);
        }
        if (change.op === 'delete') await deleteRow(tx, change.table, shape, change.pk);
        else if (change.row) await replaceRow(tx, change.table, shape, change.row);
        else throw new SyncRefusal(422, { error: 'bad_batch', table: change.table });
    }
}

/**
 * Runs `fn` in one transaction on one connection with `FOREIGN_KEY_CHECKS = 0`, restored on that connection
 * afterwards whatever happens (the setting is per connection, and the connection goes back to the pool).
 */
export async function withForeignKeysOff<T>(fn: (tx: Tx) => Promise<T>, conn: Db = db()): Promise<T> {
    return conn.connection().execute(async (c) => {
        await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(c);
        try {
            return await c.transaction().execute(fn);
        } finally {
            await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(c);
        }
    });
}
