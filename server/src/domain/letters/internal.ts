/**
 * Letters to a colleague in the same clinic (phase 6.6, decisions/0091): an internal referral or
 * request for an opinion goes to the colleague's «برای من» list instead of a link, and they answer in
 * the clinic's own pages, signed in as themselves.
 *
 * Rules:
 * - only the addressed colleague opens, reads back and answers it; their own name is recorded, not
 *   typed (they are signed in);
 * - the same lifecycle and rules as an external letter: opened on first view, read-back when the
 *   template asks for it (the requested teeth typed again), one reply never changed;
 * - nothing leaves the clinic: no link, no SMS.
 * Never: let another member of staff answer in the colleague's name.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { confirmReadBack } from './access.js';
import { takeReply } from './replies.js';

/** The letter if this user is its addressed colleague and it was sent, else 403/404. */
async function addressedTo(user: AuthUser, letterId: number) {
    const row = await db().selectFrom('letters').selectAll().where('id', '=', letterId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    if (row.recipient_kind !== 'internal' || row.recipient_staff_id !== user.clinic!.staffId || !row.sent_at) throw new HttpError(403, 'این نامه خطاب به شما نیست.');
    return row;
}

/** Whether this user is the colleague a sent letter is addressed to. No side effects. */
export const isAddressee = (user: AuthUser, letter: { recipient: { kind: string; staff_id: number | null }; sent: unknown }) =>
    letter.recipient.kind === 'internal' && !!letter.sent && letter.recipient.staff_id === user.clinic!.staffId;

/**
 * Mark a letter opened when its colleague first views it. No-op for anyone else or a later view.
 * Side effects: opened_at, sent → opened; audit `letter.opened`.
 */
export async function openedByColleague(user: AuthUser, letterId: number): Promise<void> {
    const row = await db().selectFrom('letters').select(['id', 'patient_id', 'recipient_kind', 'recipient_staff_id', 'opened_at', 'status', 'sent_at']).where('id', '=', letterId).where('clinic_id', '=', user.clinic!.clinicId).executeTakeFirst();
    if (!row || row.recipient_kind !== 'internal' || row.recipient_staff_id !== user.clinic!.staffId || !row.sent_at || row.opened_at) return;
    const done = await db().updateTable('letters').set({ opened_at: new Date(), ...(row.status === 'sent' ? { status: 'opened' } : {}) }).where('id', '=', letterId).where('opened_at', 'is', null).executeTakeFirst();
    if (Number(done.numUpdatedRows)) await audit('letter.opened', { type: 'patient', id: row.patient_id }, { letter: letterId, internal: true });
}

/** The colleague's read-back. Throws 403/404 and confirmReadBack's. Audited `letter.acknowledged`. */
export async function colleagueReadBack(user: AuthUser, letterId: number, input: unknown): Promise<void> {
    const row = await addressedTo(user, letterId);
    await confirmReadBack(row, { ...(input as object), name: user.name });
}

/** The colleague's reply. Throws 403/404 and takeReply's. Audited `letter.answered`. */
export async function colleagueReply(user: AuthUser, letterId: number, input: unknown): Promise<void> {
    await addressedTo(user, letterId);
    await takeReply(letterId, { ...(input as object), name: user.name });
}
