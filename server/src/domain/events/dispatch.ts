/**
 * Hands domain events to their consumers (decisions/0266), from the worker's tick.
 *
 * Rules:
 * - each delivery is handled in its own transaction with its row locked and still `pending`, and is marked done in
 *   that same transaction, so a delivery handled once is never handled again (two workers, a retried tick);
 * - a consumer that throws leaves nothing behind (its transaction rolls back); the delivery comes back after a
 *   growing pause (1, 2, 4… minutes, at most 6 hours) and after 8 failures it is `dead`: kept, counted in the health
 *   report (decisions/0275) and never retried by itself;
 * - at most BATCH deliveries per tick, oldest first, so one busy clinic cannot hold the worker.
 * Never: hand a consumer another clinic's event than the delivery's own, or delete an event.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { logger } from '../../lib/logger.js';
import { CONSUMERS, readEvent, type DomainEvent } from './events.js';
import { settleStoppedTreatment } from '../payments/settlement.js';
import { bookPaidStages } from '../bpms/advance.js';

/** A consumer's work for one event, in the delivery's transaction. */
export type EventHandler = (tx: Tx, e: DomainEvent) => Promise<void>;

/** Each consumer's handler; the names and their types are CONSUMERS in events.ts. */
export const HANDLERS: Record<keyof typeof CONSUMERS & string, EventHandler> = {
    'finance.settle': settleStoppedTreatment,
    'stage.payment': bookPaidStages,
};

/** How many deliveries one tick works through. */
const BATCH = 200;
/** Failures before a delivery is dead. */
export const MAX_ATTEMPTS = 8;
const MINUTE = 60_000;

/** One worker tick: due deliveries handed to their consumers. Result: how many were handled. Safe to repeat. */
export async function runEventDeliveries(now = new Date(), handlers: Record<string, EventHandler> = HANDLERS): Promise<number> {
    const due = await db().selectFrom('event_deliveries').select(['event_id', 'consumer']).where('status', '=', 'pending').where('next_at', '<=', now).orderBy('event_id').limit(BATCH).execute();
    let handled = 0;
    for (const d of due) {
        try {
            if (await deliver(d.event_id, d.consumer, handlers[d.consumer])) handled++;
        } catch (err) {
            await recordFailure(d.event_id, d.consumer, err, now);
        }
    }
    return handled;
}

/** Hand one delivery over; false when another worker already did, or it is no longer pending. */
async function deliver(eventId: number, consumer: string, handle: EventHandler | undefined): Promise<boolean> {
    return transaction(async (tx) => {
        const row = await tx.selectFrom('event_deliveries').select('status').where('consumer', '=', consumer).where('event_id', '=', eventId).forUpdate().executeTakeFirst();
        if (row?.status !== 'pending') return false;
        if (!handle) throw new Error(`no handler for consumer ${consumer}`);
        const event = await readEvent(tx, eventId);
        if (event) await handle(tx, event);
        await tx.updateTable('event_deliveries').set({ status: 'done', done_at: new Date(), last_error: null }).where('consumer', '=', consumer).where('event_id', '=', eventId).execute();
        return true;
    });
}

async function recordFailure(eventId: number, consumer: string, err: unknown, now: Date): Promise<void> {
    const row = await db().selectFrom('event_deliveries').select('attempts').where('consumer', '=', consumer).where('event_id', '=', eventId).executeTakeFirst();
    if (!row) return;
    const attempts = row.attempts + 1;
    const dead = attempts >= MAX_ATTEMPTS;
    const pause = Math.min(2 ** (attempts - 1) * MINUTE, 6 * 60 * MINUTE);
    // Only the error's message is kept: an error never carries a patient's words here, the payload has none.
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 255);
    await db()
        .updateTable('event_deliveries')
        .set({ attempts, status: dead ? 'dead' : 'pending', next_at: new Date(now.getTime() + pause), last_error: message })
        .where('consumer', '=', consumer)
        .where('event_id', '=', eventId)
        .where('status', '=', 'pending')
        .execute();
    if (dead) logger.error({ eventId, consumer, err: message }, 'event delivery dead');
}

/** Dead deliveries per clinic, for the health report (decisions/0275). No side effects. */
export async function deadDeliveries(clinicId: number): Promise<number> {
    const r = await db().selectFrom('event_deliveries').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('status', '=', 'dead').executeTakeFirst();
    return Number(r?.n ?? 0);
}
