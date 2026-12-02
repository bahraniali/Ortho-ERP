/**
 * Recovery of messages left half-sent: patient notices (messaging/notices.ts), messages to enquiries
 * (crm/messages.ts) and notifications (notifications/delivery.ts) are claimed queued → sending before each send.
 * A process stopped between the claim and the result (a crash, a kill, a deploy) left the row `sending` forever
 * and the message never went (review 2026-11-15). The worker's tick puts such rows back in the queue.
 *
 * Rules it guarantees:
 * - only rows created more than STUCK_AFTER_MS ago move. The worker's own sends never overlap this step (one tick
 *   at a time, this step first), and a send started by a request (sendNoticesNow, sendCrmMessagesNow) is of a
 *   row created moments before; no send waits more than seconds on Core or the lab, so a row this old is not in
 *   flight. There is no claim time to read (no column for it), so the creation time stands in for it;
 * - a resend after the rare wrong guess is covered by Core's idempotency key of each row (`notice-…`, `crm-…`,
 *   `notify-<id>`), as for a retry after a timeout;
 * - the attempt the claim counted stays counted, so a row that keeps failing still stops at its MAX_ATTEMPTS.
 * Must never touch rows in any other state, nor send anything itself.
 */
import { db } from '../../db/index.js';

/** How old a row still `sending` must be to count as abandoned. */
export const STUCK_AFTER_MS = 10 * 60_000;

/**
 * The worker's step: put abandoned `sending` rows of the three queues back to `queued`, for every clinic.
 * Result: how many rows moved. Side effects: those rows' status only.
 */
export async function requeueStuckSends(now: Date = new Date()): Promise<number> {
    const before = new Date(now.getTime() - STUCK_AFTER_MS);
    const moved = await Promise.all([
        db().updateTable('patient_notices').set({ status: 'queued' }).where('status', '=', 'sending').where('created_at', '<', before).executeTakeFirst(),
        db().updateTable('crm_messages').set({ status: 'queued' }).where('status', '=', 'sending').where('created_at', '<', before).executeTakeFirst(),
        db().updateTable('notifications').set({ status: 'queued' }).where('status', '=', 'sending').where('created_at', '<', before).executeTakeFirst(),
    ]);
    return moved.reduce((n, r) => n + Number(r.numUpdatedRows), 0);
}
