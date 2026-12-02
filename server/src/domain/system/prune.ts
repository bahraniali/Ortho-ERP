/**
 * The worker's pruning of rows nothing reads any more (owner's debt pass 2026-11-15): sign-in codes, break-glass
 * links, form request keys and domain events' finished deliveries grow by the day and were never deleted.
 *
 * Rules it guarantees:
 * - a row is deleted only once nothing in the app can read it to decide anything (each window below says why);
 * - deletes go in batches of `batch` rows, so a large first run never holds a table's locks for
 *   long; at most `maxBatches` per table per run, the rest waits for the next run;
 * - it runs once an hour from the worker (`PRUNE_MINUTE`), and is safe to repeat; read notifications only in the
 *   night's run (`NOTIFICATION_PRUNE_HOUR_UTC`), since finding them walks the table;
 * - a staff notification goes a year after it was read (owner's decision 2026-11-15: «اعلان یک سال»); an unread
 *   one stays, whatever its age.
 * Never: touch audit_logs (kept for good, owner's decision 2026-11-15: who opened a record is a medical and legal
 * record), an unread notification, a dead or pending event delivery, or any clinical or financial record.
 */
import { db } from '../../db/index.js';

const DAY_MS = 86_400_000;

/** The minute of each hour the worker prunes in: once an hour is plenty for rows that only grow slowly. */
export const PRUNE_MINUTE = 37;

/**
 * A sign-in code lives two minutes, and the resend limit counts the last hour's codes per number (otp.ts); a day
 * leaves a wide margin for both.
 */
const OTP_KEEP_MS = DAY_MS;
/** A break-glass link is refused once expired or used (used ones expire ten minutes after they were made). */
const LOGIN_LINK_KEEP_MS = DAY_MS;
/**
 * A request key only stops a retried or double-clicked submit of a form that is still open (decisions/0261; the
 * page takes a new key after each success); thirty days covers any tab left open and resubmitted.
 */
const REQUEST_KEY_KEEP_MS = 30 * DAY_MS;
/** A delivered event is never handed out again; thirty days keeps a month to look into what a consumer did. */
const DELIVERY_KEEP_MS = 30 * DAY_MS;

/**
 * A read notification has done its job; a year keeps last year's «اعلان‌ها» for anyone looking back (owner's decision
 * 2026-11-15).
 */
const NOTIFICATION_KEEP_MS = 365 * DAY_MS;
/** The UTC hour of the night run that also prunes notifications (00 UTC is 03:30 in Tehran, out of clinic hours). */
export const NOTIFICATION_PRUNE_HOUR_UTC = 0;

/** How to batch the deletes; the defaults suit the worker, tests pass small numbers. */
export interface PruneOptions {
    batch?: number;
    maxBatches?: number;
}

/**
 * Delete the spent rows of every pruned table as of `now`. Result: how many rows were deleted in all.
 * Side effects: the deletes; nothing is audited (none of these rows is a record of what someone did).
 */
export async function pruneSpentRows(now = new Date(), opts: PruneOptions = {}): Promise<number> {
    const before = (ms: number) => new Date(now.getTime() - ms);
    const steps: Array<(limit: number) => Promise<number>> = [
        (limit) => deleted(db().deleteFrom('otp_codes').where('created_at', '<', before(OTP_KEEP_MS)).orderBy('id').limit(limit).executeTakeFirst()),
        (limit) => deleted(db().deleteFrom('login_links').where('expires_at', '<', before(LOGIN_LINK_KEEP_MS)).orderBy('id').limit(limit).executeTakeFirst()),
        (limit) => deleted(db().deleteFrom('request_keys').where('created_at', '<', before(REQUEST_KEY_KEEP_MS)).orderBy('created_at').limit(limit).executeTakeFirst()),
        // No ORDER BY here: sorting every delivered row for each batch took 285 ms at 200k rows; the status index
        // walks them roughly oldest first anyway, and which spent row goes first does not matter.
        (limit) => deleted(db().deleteFrom('event_deliveries').where('status', '=', 'done').where('done_at', '<', before(DELIVERY_KEEP_MS)).limit(limit).executeTakeFirst()),
    ];
    if (now.getUTCHours() === NOTIFICATION_PRUNE_HOUR_UTC) {
        steps.push((limit) => deleted(db().deleteFrom('notifications').where('read_at', '<', before(NOTIFICATION_KEEP_MS)).orderBy('id').limit(limit).executeTakeFirst()));
    }
    let total = 0;
    for (const step of steps) total += await inBatches(step, opts.batch ?? 1000, opts.maxBatches ?? 50);
    return total;
}

/** Run one table's delete until a batch comes back short or the run's batches are used up. */
async function inBatches(step: (limit: number) => Promise<number>, batch: number, maxBatches: number): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
        const n = await step(batch);
        total += n;
        if (n < batch) break;
    }
    return total;
}

async function deleted(result: Promise<{ numDeletedRows: bigint }>): Promise<number> {
    return Number((await result).numDeletedRows);
}
