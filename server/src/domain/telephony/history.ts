/**
 * The calls of one patient or one enquiry (decisions/0141), as the patient's timeline and the lead
 * page show them: placed from the app or reported by Telefonchy, with who made them, how they ended
 * and the note written after.
 *
 * Rules: read only; a guardian's call counts as the patient's (the row was tied to the patient when
 * it was stored); notes are opened here, for staff who may see the record.
 * Never: write, or read another clinic's calls.
 */
import { db } from '../../db/index.js';
import { open } from '../../lib/crypto.js';
import { CALL_RESULTS, type CallResult } from '../../../../shared/callResults.js';

/** How a call went, as the person who made it says (decisions/0139, 0300): one list with the browser's sheet. */
export { CALL_RESULTS, type CallResult };

/** How a call ended, in the desk's words. A call still ringing has no final word yet. */
export const CALL_STATUSES: Record<string, string> = {
    answered: 'جواب داده شد',
    no_answer: 'بی‌پاسخ',
    busy: 'مشغول',
    failed: 'برقرار نشد',
};

/** One call as the pages show it. */
export interface CallLine {
    id: number;
    direction: 'in' | 'out';
    number: string;
    at: Date;
    status: string;
    /** The person's own word on it («نوبت گرفت»…), or null. */
    result: string | null;
    note: string | null;
    talk_seconds: number | null;
    by: string | null;
    /** A missed call in: someone has to call back. */
    missed: boolean;
}

/** The calls of a patient or of a lead, newest first, at most `limit`. No side effects. */
export async function callsOf(clinicId: number, of: { patientId: number } | { leadId: number }, limit = 200): Promise<CallLine[]> {
    let q = db()
        .selectFrom('phone_calls as c')
        .leftJoin('staff as s', 's.id', 'c.staff_id')
        .leftJoin('users as u', 'u.id', 's.user_id')
        .select(['c.id', 'c.direction', 'c.number', 'c.started_at', 'c.status', 'c.result', 'c.note', 'c.talk_seconds', 'u.name as by'])
        .where('c.clinic_id', '=', clinicId);
    q = 'patientId' in of ? q.where('c.patient_id', '=', of.patientId) : q.where('c.lead_id', '=', of.leadId);
    const rows = await q.orderBy('c.started_at', 'desc').orderBy('c.id', 'desc').limit(limit).execute();
    return rows.map((r) => ({
        id: r.id,
        direction: r.direction === 'out' ? 'out' : 'in',
        number: r.number,
        at: r.started_at,
        status: CALL_STATUSES[r.status] ?? 'در حال تماس',
        result: r.result ? CALL_RESULTS[r.result as CallResult] ?? null : null,
        note: open(r.note),
        talk_seconds: r.talk_seconds,
        by: r.by,
        missed: r.direction === 'in' && r.status !== 'answered',
    }));
}
