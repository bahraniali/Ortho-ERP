/**
 * The worker's leader lock (decisions/0377): of all the processes that run the worker against one database, only
 * the one holding a MariaDB named lock (`GET_LOCK`) runs a tick.
 *
 * Why: a blue-green update (decisions/0379) keeps the old and the new version running together for a few minutes,
 * and `cli worker` can run beside a web process with RUN_WORKER left on. Without one leader every reminder, notice
 * and payment notice would go out twice.
 *
 * Rules it guarantees:
 * - the lock lives on its own connection, never one from the pool, because a named lock belongs to the connection
 *   that took it and the pool would hand that connection to other queries;
 * - the lock is tried without waiting (`GET_LOCK(name, 0)`): a follower simply skips its tick and tries again on
 *   the next one, so the new version takes over within one interval of the old one stopping;
 * - when the connection drops (database restart, network) leadership is lost at once, and MariaDB frees the lock
 *   for the next process; a holder never assumes it still leads without asking the database.
 *
 * It must never wait for the lock, nor be used for anything but deciding who runs background work.
 */
import { createConnection, type Connection, type ConnectionOptions } from 'mysql2/promise';
import { config } from '../../config.js';

/** Whether this process leads now; `release` gives the lock up (on shutdown) so the next process takes over at once. */
export interface LeaderLock {
    /** True when this process holds the lock, trying to take it when free. Never throws: a failure means "not leader". */
    holds(): Promise<boolean>;
    /** Release the lock and close its connection; safe to call twice. */
    release(): Promise<void>;
}

/** MariaDB's limit on a lock name. */
const MAX_NAME = 64;

/**
 * The worker's lock for this app's database. The name carries the database so two apps (or two test workers) on one
 * MariaDB server never share a lock.
 * @param purpose a short word for what the lock guards, e.g. `worker`.
 */
export function workerLeaderLock(purpose = 'worker'): LeaderLock {
    const { host, port, database, user, password } = config.db;
    // Named locks are server-wide, so the connection needs no default database.
    return leaderLock(`ortho_clinic_${purpose}:${database}`, { host, port, user, password });
}

/**
 * A leader lock with the given name over its own connection.
 * @param name the lock's name (cut to 64 characters).
 * @param options how to reach the database.
 */
export function leaderLock(name: string, options: ConnectionOptions): LeaderLock {
    const lockName = name.slice(0, MAX_NAME);
    let conn: Connection | null = null;

    const drop = async () => {
        const c = conn;
        conn = null;
        await c?.end().catch(() => c.destroy());
    };

    const take = async (): Promise<boolean> => {
        const c = await createConnection(options);
        // A dropped connection loses the lock in MariaDB too; forget it so the next call asks again.
        c.on('error', () => {
            if (conn === c) conn = null;
        });
        const [rows] = await c.query('SELECT GET_LOCK(?, 0) AS got', [lockName]);
        if (Number((rows as Array<{ got: unknown }>)[0]?.got) === 1) {
            conn = c;
            return true;
        }
        await c.end();
        return false;
    };

    const stillMine = async (c: Connection): Promise<boolean> => {
        const [rows] = await c.query('SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS mine', [lockName]);
        return Number((rows as Array<{ mine: unknown }>)[0]?.mine) === 1;
    };

    return {
        async holds() {
            try {
                if (conn && (await stillMine(conn))) return true;
                await drop();
                return await take();
            } catch {
                await drop();
                return false;
            }
        },
        async release() {
            try {
                await conn?.query('SELECT RELEASE_LOCK(?)', [lockName]);
            } catch {
                // Closing the connection below frees the lock anyway.
            }
            await drop();
        },
    };
}
