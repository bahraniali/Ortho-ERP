/**
 * express-session store on the `web_sessions` table.
 *
 * Rules: a row past its `expires` is never handed back; expired rows are pruned at most every 15
 * minutes after a write. The expiry moves only when the session is saved (see `touch`).
 * Never: log session data, which holds the CSRF token and sign-in state.
 */
import session from 'express-session';
import { db, sql } from '../db/index.js';
import { logger } from '../lib/logger.js';

/** The express-session store backed by the `web_sessions` table. */
export class DbSessionStore extends session.Store {
    private lastPrune = 0;

    constructor(private readonly ttlSeconds: number) {
        super();
    }

    private expiry(sess: session.SessionData): number {
        const ms = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + this.ttlSeconds * 1000;
        return Math.floor(ms / 1000);
    }

    get(sid: string, cb: (err: unknown, session?: session.SessionData | null) => void): void {
        db()
            .selectFrom('web_sessions')
            .select(['data', 'expires'])
            .where('session_id', '=', sid)
            .executeTakeFirst()
            .then((row) => {
                if (!row || row.expires < Math.floor(Date.now() / 1000)) return cb(null, null);
                try {
                    cb(null, JSON.parse(row.data ?? '{}'));
                } catch {
                    cb(null, null);
                }
            }, cb);
    }

    set(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void): void {
        const data = JSON.stringify(sess);
        const expires = this.expiry(sess);
        db()
            .insertInto('web_sessions')
            .values({ session_id: sid, expires, data })
            .onDuplicateKeyUpdate({ expires, data })
            .execute()
            .then(
                () => {
                    this.prune();
                    cb?.();
                },
                (e) => cb?.(e),
            );
    }

    destroy(sid: string, cb?: (err?: unknown) => void): void {
        db().deleteFrom('web_sessions').where('session_id', '=', sid).execute().then(() => cb?.(), (e) => cb?.(e));
    }

    /**
     * Deliberately writes nothing. express-session calls this after every request that left the
     * session unchanged; the expiry moves forward instead when the app refreshes the session
     * (`refreshedAt`, at most every SESSION_REFRESH_MS), which saves the row through `set`. One
     * UPDATE per page view was most of the clinic's writes (decisions/0029).
     */
    override touch(_sid: string, _sess: session.SessionData, cb?: (err?: unknown) => void): void {
        cb?.();
    }

    private prune(): void {
        if (Date.now() - this.lastPrune < 15 * 60_000) return;
        this.lastPrune = Date.now();
        db()
            .deleteFrom('web_sessions')
            .where('expires', '<', Math.floor(Date.now() / 1000))
            .execute()
            .catch((err) => logger.warn({ err }, 'session prune failed'));
    }
}

/**
 * End every other signed-in session of a person (all their browsers but this one), e.g. after they
 * change their password, so whoever knew the old one is signed out too (security audit 2026-11-09).
 * Returns how many sessions ended. Side effect: rows deleted from `web_sessions`.
 */
export async function endOtherSessions(userId: number, keepSessionId: string): Promise<number> {
    const r = await db()
        .deleteFrom('web_sessions')
        .where(sql<boolean>`JSON_VALUE(data, '$.userId') = ${String(userId)}`)
        .where('session_id', '!=', keepSessionId)
        .executeTakeFirst();
    return Number(r.numDeletedRows);
}
