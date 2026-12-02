/**
 * What a call's result does (decisions/0300, owner's go 2026-11-09), the same whether the call went through
 * Telefonchy (calls.ts `recordCallResult`) or the phone in hand (`recordManualCall`): the lead's log gets the
 * call, and the person's call tasks close when the call reached them or get one more try, due tomorrow, when it
 * did not; «بعداً زنگ بزنید» sets the day to call again; «درمان می‌خواهد» from a number nobody has makes the
 * enquiry, which until then was only a «تماس برگشتی» task.
 *
 * Rules:
 * - reached or not is the result's own word (shared/callResults.ts `UNREACHED_RESULTS`);
 * - the day to call again is the lead's follow-up day for an enquiry (its follow-up task comes on that day), else
 *   a «تماس دوباره» task for the person who called, due that day (`callback:<number>`, one open per number);
 * - every task change is done by the person who recorded the call.
 * Never: dial, or touch another clinic's records.
 */
import { db } from '../../db/index.js';
import { jalaliLabel, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { CALL_LATER, CALL_RESULTS, UNREACHED_RESULTS, WANTS_TREATMENT, type CallResult } from '../../../../shared/callResults.js';
import { syncLeadFollowTask } from '../crm/leadFollow.js';
import { leadFromCall, logLeadCall } from '../crm/leads.js';
import { closeCallTasks, retryCallTasks } from '../tasks/callTasks.js';
import { createTask } from '../tasks/tasks.js';

/** One recorded call, as both ways of calling know it. */
export interface CallOutcome {
    clinicId: number;
    userId: number;
    /** The caller's staff row, who owns a «تماس دوباره» task. */
    staffId: number | null;
    number: string;
    patientId: number | null;
    leadId: number | null;
    result: CallResult;
    note: string | null;
    /** The day to call again, for «بعداً زنگ بزنید». */
    callOn: IsoDate | null;
}

/** Evening of the day, the due time of tasks without a clock of their own. */
const DUE_MINUTES = 20 * 60;

/** The line the lead's log and the task's history keep: the result, the day to call again, the note. */
export function outcomeLine(o: Pick<CallOutcome, 'result' | 'note' | 'callOn'>): string {
    return [CALL_RESULTS[o.result], o.callOn ? `تماس دوباره ${jalaliLabel(o.callOn)}` : null, o.note].filter(Boolean).join('، ');
}

/**
 * Apply one call's result: the lead's log, the person's call tasks, the day to call again and, for an unknown
 * number that wants treatment, the new enquiry. Result: the lead the call now belongs to, if any. Side effects:
 * lead log entries, tasks, a lead and the number's calls tied to it.
 */
export async function applyCallOutcome(o: CallOutcome, now: Date = new Date()): Promise<{ leadId: number | null }> {
    let leadId = o.leadId;
    if (o.result === WANTS_TREATMENT && !o.patientId && !leadId) leadId = await enquiryFromCall(o);
    const line = outcomeLine(o);
    if (leadId && leadId === o.leadId) await logLeadCall(o.clinicId, leadId, line, o.userId);
    const party = { clinicId: o.clinicId, patientId: o.patientId, leadId, number: o.number };
    const reached = !UNREACHED_RESULTS.includes(o.result);
    if (reached) await closeCallTasks(db(), party, o.userId);
    else await retryCallTasks(db(), party, line, o.userId, now);
    if (o.result === CALL_LATER && o.callOn) await callAgainOn({ ...o, leadId }, o.callOn);
    else if (reached && leadId && leadId === o.leadId) await clearWorkedDay(o.clinicId, leadId, localDate(now));
    return { leadId };
}

/**
 * A call that reached the lead was the follow-up of a day that has come (decisions/0302, the lead page's call sheet):
 * that day is cleared, as a note does (crm/leads.ts `addLeadNote`), so the worker does not make the same day's task
 * again. A later day stays.
 */
async function clearWorkedDay(clinicId: number, leadId: number, today: IsoDate): Promise<void> {
    await db().updateTable('leads').set({ next_follow_up_on: null, updated_at: new Date() }).where('id', '=', leadId).where('clinic_id', '=', clinicId).where('next_follow_up_on', '<=', today).execute();
    await syncLeadFollowTask(db(), clinicId, leadId, today);
}

/**
 * The enquiry for an unknown number, named as its «تماس برگشتی» task was (Telefonchy's phone book, when it had the
 * number: the task then keeps the number in its text), and the number's earlier calls tied to it.
 */
async function enquiryFromCall(o: CallOutcome): Promise<number> {
    const callback = await db().selectFrom('tasks').select(['title', 'body']).where('clinic_id', '=', o.clinicId).where('open_ref', '=', `callback:${o.number}`).executeTakeFirst();
    const name = callback?.body ? callback.title.replace(/^تماس برگشتی:\s*/, '') : null;
    const leadId = await leadFromCall(o.clinicId, o.number, name, o.userId);
    await db().updateTable('phone_calls').set({ lead_id: leadId }).where('clinic_id', '=', o.clinicId).where('number', '=', o.number).where('lead_id', 'is', null).where('patient_id', 'is', null).execute();
    return leadId;
}

/** «بعداً زنگ بزنید»: the enquiry's follow-up day, or a «تماس دوباره» task for the caller on that day. */
async function callAgainOn(o: CallOutcome, day: IsoDate): Promise<void> {
    if (o.leadId) {
        await db().updateTable('leads').set({ next_follow_up_on: day, updated_at: new Date() }).where('id', '=', o.leadId).where('clinic_id', '=', o.clinicId).where('status', 'in', ['new', 'contacted', 'booked', 'consulted']).execute();
        await syncLeadFollowTask(db(), o.clinicId, o.leadId, localDate());
        return;
    }
    const who = o.patientId ? await db().selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', o.patientId).executeTakeFirst() : undefined;
    await createTask({
        clinicId: o.clinicId,
        kind: 'front',
        category: 'call',
        title: `تماس دوباره: ${who ? `${who.first_name} ${who.last_name}`.trim() : o.number}`,
        body: o.note ? `${o.number} · ${o.note}` : o.number,
        patientId: o.patientId,
        staffId: o.staffId,
        role: o.staffId ? null : 'reception',
        dueAt: zonedInstant(day, DUE_MINUTES),
        source: 'call',
        sourceRef: `callback:${o.number}`,
        createdBy: o.userId,
    });
}
