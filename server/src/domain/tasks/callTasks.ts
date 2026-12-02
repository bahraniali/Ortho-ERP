/**
 * Call tasks close with the call itself (decisions/0300, owner's go 2026-11-09): a task whose work is to phone a
 * patient or an enquirer («تماس اول با متقاضی», «تماس: قسط عقب‌افتاده», «تماس برای شروع درمان», a callback, the
 * lead's follow-up day, a lost patient) is closed by recording the call's result with that person, as the
 * Telefonchy callback already was (telephony/inbound.ts); a call that did not reach them counts one more try and
 * moves those tasks to tomorrow instead, as «جواب نداد» on the task would.
 *
 * Rules:
 * - a call task is an open task of the same patient, lead or callback number whose category is «تماس» or whose
 *   title starts with «تماس», a callback (`callback:<number>`), a lead's follow-up (`lead:<id>:follow`) or a
 *   missed visit's follow-up (`appt:<id>:no_show`); a process stage's own task never is, only its outcome closes it;
 * - the caller closes them, so `done_by` is the person who recorded the call;
 * - writes in the caller's connection, so the tasks close with the call's own record.
 * Never: close a task of another person or another clinic, or a task that is not about calling.
 */
import type { Conn } from '../../db/index.js';
import { tryAgainTomorrow } from './rowActions.js';

/** Who was called: a patient, an enquiry, and the number (for a callback not tied to either). */
export interface CalledParty {
    clinicId: number;
    patientId?: number | null;
    leadId?: number | null;
    number?: string | null;
}

/** The ids of the open call tasks of this party; none when it names nobody. */
export async function openCallTasks(conn: Conn, p: CalledParty): Promise<number[]> {
    if (!p.patientId && !p.leadId && !p.number) return [];
    const rows = await conn
        .selectFrom('tasks')
        .select('id')
        .where('clinic_id', '=', p.clinicId)
        .where('status', '=', 'open')
        .where((eb) => eb.or([eb('source', '!=', 'process'), eb('source_ref', 'not like', 'stage:%')]))
        .where((eb) => {
            const whose = [];
            if (p.patientId) whose.push(eb('patient_id', '=', p.patientId));
            if (p.leadId) whose.push(eb('lead_id', '=', p.leadId));
            if (p.number) whose.push(eb('source_ref', '=', `callback:${p.number}`));
            return eb.or(whose);
        })
        .where((eb) =>
            eb.or([
                eb('category', '=', 'call'),
                eb('title', 'like', 'تماس%'),
                eb('source_ref', 'like', 'callback:%'),
                eb('source_ref', 'like', 'lead:%:follow'),
                eb('source_ref', 'like', 'appt:%:no_show'),
            ]),
        )
        .execute();
    return rows.map((r) => r.id);
}

/** Close this party's open call tasks as done by `by`, because the call reached them. Returns how many. */
export async function closeCallTasks(conn: Conn, p: CalledParty, by: number | null): Promise<number> {
    const ids = await openCallTasks(conn, p);
    if (!ids.length) return 0;
    const r = await conn.updateTable('tasks').set({ status: 'done', done_by: by, done_at: new Date() }).where('id', 'in', ids).where('status', '=', 'open').executeTakeFirst();
    return Number(r.numUpdatedRows ?? 0);
}

/** One more try on each of this party's open call tasks, due tomorrow, because the call did not reach them. Returns how many. */
export async function retryCallTasks(conn: Conn, p: CalledParty, note: string | null, by: number | null, now: Date = new Date()): Promise<number> {
    const ids = await openCallTasks(conn, p);
    for (const id of ids) await tryAgainTomorrow(conn, p.clinicId, id, note, by, now);
    return ids.length;
}
