/**
 * The database connection: one Kysely instance over a mysql2 pool per process, transactions, and work that
 * runs only after a transaction commits.
 * Rules it guarantees: services take a `Conn` (the root or an open transaction) so they compose inside one
 * transaction; `afterCommit` work never runs when the transaction rolls back.
 * Never: open a second pool for the same database in one process.
 */
import { Kysely, MysqlDialect, sql, type LogEvent, type Transaction } from 'kysely';
import { createPool, type Pool } from 'mysql2';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.js';
import { recordQuery } from '../lib/context.js';
import { mirrorWritePlugin } from './mirrorWrites.js';
import type { DB } from './schema.js';

export type Db = Kysely<DB>;
export type Tx = Transaction<DB>;
/** Either the root connection or an open transaction; services accept both. */
export type Conn = Db | Tx;

let pool: Pool | null = null;
let instance: Db | null = null;

export function createDb(overrides: Partial<typeof config.db> = {}): { db: Db; pool: Pool } {
    const c = { ...config.db, ...overrides };
    const p = createPool({
        host: c.host,
        port: c.port,
        database: c.database,
        user: c.user,
        password: c.password,
        charset: 'utf8mb4_unicode_ci',
        // Timestamps are UTC wall-clock values.
        timezone: 'Z',
        // DATE columns (birth dates, booking days, windows) stay plain "YYYY-MM-DD" strings.
        dateStrings: ['DATE'],
        supportBigNumbers: true,
        bigNumberStrings: false,
        decimalNumbers: true,
        connectionLimit: c.poolSize,
    });
    p.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
    const log = (e: LogEvent) => void (e.level === 'query' && recordQuery(e.queryDurationMillis));
    // A cloud mirror refuses builder writes to the tables the clinic server sends it (decisions/0364).
    return { db: new Kysely<DB>({ dialect: new MysqlDialect({ pool: p }), log, plugins: [mirrorWritePlugin] }), pool: p };
}

export function db(): Db {
    if (!instance) {
        const created = createDb();
        instance = created.db;
        pool = created.pool;
    }
    return instance;
}

export async function closeDb(): Promise<void> {
    if (instance) await instance.destroy();
    instance = null;
    pool = null;
}

const afterCommitStore = new AsyncLocalStorage<Array<() => unknown>>();

/**
 * Run work in a transaction. Nested calls reuse the outer transaction, and callbacks registered with afterCommit run once the outermost commits.
 */
export async function transaction<T>(fn: (tx: Tx) => Promise<T>, conn: Conn = db()): Promise<T> {
    if (conn.isTransaction) return fn(conn as Tx);
    const callbacks: Array<() => unknown> = [];
    const result = await afterCommitStore.run(callbacks, () => (conn as Db).transaction().execute(fn));
    for (const cb of callbacks) {
        try {
            await cb();
        } catch (e) {
            const { logger } = await import('../lib/logger.js');
            logger.error({ err: e }, 'afterCommit callback failed');
        }
    }
    return result;
}

/** Defer work until the surrounding transaction commits; runs immediately outside one. */
export function afterCommit(cb: () => unknown): void {
    const store = afterCommitStore.getStore();
    if (store) store.push(cb);
    else void Promise.resolve().then(cb);
}

export { sql };
