/**
 * The outbox of messages that waited for Ortho Core (desktop edition, decisions/0360, contract §9).
 *
 * Responsible for: the worker step that hands `core_outbox` rows to Core once it answers again.
 * The rows are written by `sendClinicMessage` (messaging/core.ts) when Core could not be reached.
 *
 * Rules it guarantees:
 * - each row is sent with the idempotency key it was queued with, so Core charges it once even if
 *   a send timed out after Core accepted it;
 * - a row is claimed (its next attempt moved forward) before it is sent, so two workers never send
 *   the same row at once; a failure Core may accept later backs off, up to an hour;
 * - a row still unsent after STALE_HOURS is given up (`failed`, "stale"): a visit reminder or a
 *   notice that late would mislead (the same rule as notices.ts);
 * - while Core does not answer nothing is tried, and the batch stops at the first "no answer".
 * Never: log the text or the number (they name a patient), or run on a mirror (writer only).
 */
import { db, sql } from '../../db/index.js';
import { open } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { isWriter } from '../edition/edition.js';
import { coreReachable } from '../system/connectivity.js';
import { CoreApiError, type OutgoingMessage, postClinicMessage, worthRetrying } from './core.js';

const BATCH = 100;
/** Older than this, the message is no longer worth sending (see the header). */
export const OUTBOX_STALE_HOURS = 24;
const MAX_ATTEMPTS = 50;
const CLAIM_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 3_600_000;

/**
 * Worker step (contract §7, writer): give up stale rows, then send the due ones while Core answers.
 * Returns how many were sent. Side effects: messages charged to each clinic's wallet in Core.
 */
export async function sendQueuedCoreMessages(now = new Date()): Promise<number> {
    if (!isWriter()) return 0;
    await db()
        .updateTable('core_outbox')
        .set({ status: 'failed', last_error: 'stale' })
        .where('status', '=', 'queued')
        .where('created_at', '<', new Date(now.getTime() - OUTBOX_STALE_HOURS * 3_600_000))
        .execute();
    const due = await db().selectFrom('core_outbox').selectAll().where('status', '=', 'queued').where('next_attempt_at', '<=', now).orderBy('id').limit(BATCH).execute();
    if (!due.length || !(await coreReachable())) return 0;
    let sent = 0;
    for (const row of due) {
        const claim = await db()
            .updateTable('core_outbox')
            .set({ attempts: sql`attempts + 1`, next_attempt_at: new Date(now.getTime() + CLAIM_MS) })
            .where('id', '=', row.id)
            .where('status', '=', 'queued')
            .where('next_attempt_at', '<=', now)
            .executeTakeFirst();
        if (!Number(claim.numUpdatedRows)) continue;
        const outcome = await sendOne(row, now);
        if (outcome === 'sent') sent++;
        if (outcome === 'unreachable') break;
    }
    return sent;
}

type Outcome = 'sent' | 'later' | 'failed' | 'unreachable';

async function sendOne(row: { id: number; clinic_id: number; idempotency_key: string; message_sealed: string; attempts: number }, now: Date): Promise<Outcome> {
    const update = db().updateTable('core_outbox').where('id', '=', row.id);
    const clinic = await db().selectFrom('clinics').select('core_account_id').where('id', '=', row.clinic_id).executeTakeFirst();
    if (!clinic?.core_account_id) {
        await update.set({ status: 'failed', last_error: 'no wallet' }).execute();
        return 'failed';
    }
    const message = JSON.parse(open(row.message_sealed) ?? '{}') as OutgoingMessage;
    try {
        await postClinicMessage(clinic.core_account_id, message, row.idempotency_key);
        await update.set({ status: 'sent', sent_at: new Date(), last_error: null }).execute();
        return 'sent';
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        const attempts = row.attempts + 1;
        const again = worthRetrying(e) && attempts < MAX_ATTEMPTS;
        const backoff = Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.min(attempts, 10));
        await update.set({ status: again ? 'queued' : 'failed', last_error: `${e.code}: ${e.message}`.slice(0, 500), next_attempt_at: new Date(now.getTime() + (e.status === 0 ? 60_000 : backoff)) }).execute();
        logger.warn({ clinic: row.clinic_id, outbox: row.id, status: e.status, code: e.code }, 'queued message not sent');
        if (e.status === 0) return 'unreachable';
        return again ? 'later' : 'failed';
    }
}
