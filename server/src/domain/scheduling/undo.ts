/**
 * «برگرداندن» after a status change on the calendar (owner's decisions 2026-11-15, after decisions/0321): a check-in,
 * a no-show or a cancellation is done at once and the toast offers to take it back, instead of asking «are you sure?».
 * Research for non-expert users favours a forgiving undo over a confirmation box (decisions/0321).
 *
 * Rules:
 * - only a move from «قطعی» is offered back (`offerUndo`), and never for a visit with money on it: a payment's
 *   refund or credit is finance's decision, so money keeps its confirmations;
 * - the step is kept by the server in the session, never taken from the browser;
 * - only the same person, within UNDO_MINUTES, while the move is still the appointment's last event and nothing
 *   outside acted on it: no message to the patient left yet, no waitlist offer made from the freed time, no other
 *   visit booked that day since, no unit or clinical work on the visit;
 * - each side effect of the move is taken back in the same transaction (the visit opened at check-in, the queued
 *   cancellation notice, the waitlist opening, the no-show's follow-up task and notifications, the lead's «نوبت گرفت»),
 *   the history keeps both events, and it is audited `appointment.status_undone`.
 * Never: move an appointment of another clinic, or undo a step something else came after.
 */
import { type Tx, transaction } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import { restoreConsultVisit } from '../crm/leads.js';
import type { AuthUser } from '../identity/users.js';
import { lockAppointment, logEvent } from './transitions.js';
import type { Status } from './types.js';

/**
 * One status change as «برگرداندن» needs it: the appointment, where it went, the same-day visits checked in with it,
 * and the clinic's newest appointment id at that moment (a visit booked since then has a larger id).
 */
export interface StatusStep {
    appointmentId: number;
    to: Status;
    with: number[];
    bookedUpTo: number;
}

/** The moves that can be taken back, all from «قطعی». */
const UNDOABLE: Status[] = ['checked_in', 'no_show', 'cancelled_by_clinic', 'cancelled_by_patient'];

/** How long a move can be taken back (as tasks/undo.ts and crm/leads.ts): long enough to notice a slip. */
const UNDO_MINUTES = 5;

const TOO_LATE = 'دیگر نمی‌شود برگرداند؛ وضعیت را از تقویم درست کنید.';

/**
 * The step to keep when this move is offered back (from «قطعی», one of UNDOABLE, no money on the visit), else null.
 * Called in changeStatus's transaction, its day locked, before the move's side effects (a cancellation cancels
 * pending payments); changeStatus fills `with`. No side effects.
 */
export async function undoableStep(tx: Tx, a: { id: number; clinic_id: number; status: string }, to: Status): Promise<StatusStep | null> {
    if (a.status !== 'confirmed' || !UNDOABLE.includes(to) || (await hasMoney(tx, a.id))) return null;
    const newest = await tx.selectFrom('appointments').select((eb) => eb.fn.max('id').as('id')).where('clinic_id', '=', a.clinic_id).executeTakeFirst();
    return { appointmentId: a.id, to, with: [], bookedUpTo: Number(newest?.id ?? 0) };
}

/**
 * Take a status change back to «قطعی». Errors: 404 for an appointment of another clinic; 422 on `status` when it is
 * too late, someone else moved it, something came after it, or the patient was already told. Side effects: the
 * appointments' status and events, the reversed side effects listed in the module header, audit
 * `appointment.status_undone` per appointment.
 */
export async function undoStatusStep(user: AuthUser, step: StatusStep, now: Date = new Date()): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        for (const id of [step.appointmentId, ...step.with]) {
            const a = await lockAppointment(tx, clinicId, id);
            await assertFresh(tx, a, step.to, user.id, now);
            await reverseEffects(tx, a, step, user.id);
            await tx.updateTable('appointments').set({ status: 'confirmed', updated_at: new Date() }).where('id', '=', id).execute();
            await logEvent(tx, clinicId, id, step.to, 'confirmed', 'برگردانده شد', user.id);
            await audit('appointment.status_undone', { type: 'appointment', id }, { from: step.to, to: 'confirmed' }, tx);
        }
    });
}

/** The move is this person's, recent, still the appointment's last event, and the visit has no money on it. */
async function assertFresh(tx: Tx, a: { id: number; status: string }, to: Status, userId: number, now: Date): Promise<void> {
    const last = await tx.selectFrom('appointment_events').select(['to_status', 'actor_user_id', 'created_at']).where('appointment_id', '=', a.id).orderBy('id', 'desc').executeTakeFirst();
    const fresh = !!last && last.to_status === to && last.actor_user_id === userId && now.getTime() - new Date(last.created_at).getTime() <= UNDO_MINUTES * 60_000;
    if (a.status !== to || !fresh || (await hasMoney(tx, a.id))) throw ValidationError.of('status', TOO_LATE);
}

async function hasMoney(tx: Tx, appointmentId: number): Promise<boolean> {
    return !!(await tx.selectFrom('payments').select('id').where('appointment_id', '=', appointmentId).executeTakeFirst());
}

type Locked = { id: number; clinic_id: number; lead_id: number | null; day: string | Date };

async function reverseEffects(tx: Tx, a: Locked, step: StatusStep, userId: number): Promise<void> {
    if (step.to === 'checked_in') return dropOpenedVisit(tx, a.id);
    if (step.to === 'no_show') await dropMissedFollowUp(tx, a);
    else await giveTimeBack(tx, a, step.bookedUpTo);
    await restoreConsultVisit(tx, a, userId);
}

/** The visit check-in opened goes, unless work began on it (a unit, a call for the doctor, a clinical session). */
async function dropOpenedVisit(tx: Tx, appointmentId: number): Promise<void> {
    const v = await tx.selectFrom('visits').select('id').where('appointment_id', '=', appointmentId).forUpdate().executeTakeFirst();
    if (!v) return;
    const begun = await tx
        .selectFrom('visits as v')
        .select('v.id')
        .where('v.id', '=', v.id)
        .where((eb) =>
            eb.or([
                eb.exists(eb.selectFrom('unit_assignments').select('id').whereRef('visit_id', '=', 'v.id')),
                eb.exists(eb.selectFrom('queue_calls').select('id').whereRef('visit_id', '=', 'v.id')),
                eb.exists(eb.selectFrom('clinical_sessions').select('id').whereRef('visit_id', '=', 'v.id')),
            ]),
        )
        .executeTakeFirst();
    if (begun) throw ValidationError.of('status', 'بیمار روی یونیت نشسته یا کار بالینی‌اش شروع شده؛ پذیرش برنمی‌گردد.');
    await tx.deleteFrom('visits').where('id', '=', v.id).execute();
}

/**
 * The no-show's follow-up task is dropped and its notifications withdrawn while still queued; one already sent to
 * the patient keeps the step. Deleted, not marked, so a later real no-show is told again (the key is unique).
 */
async function dropMissedFollowUp(tx: Tx, a: Locked): Promise<void> {
    const key = `no_show:${a.id}`;
    const sent = await tx.selectFrom('notifications').select('id').where('clinic_id', '=', a.clinic_id).where('dedupe_key', '=', key).where('channel', '!=', 'in_app').where('status', '!=', 'queued').executeTakeFirst();
    if (sent) throw ValidationError.of('status', 'پیام عدم حضور به بیمار رفته است؛ نوبت تازه بدهید.');
    await tx.deleteFrom('notifications').where('clinic_id', '=', a.clinic_id).where('dedupe_key', '=', key).execute();
    await tx.updateTable('tasks').set({ status: 'dropped' }).where('clinic_id', '=', a.clinic_id).where('source_ref', '=', `appt:${a.id}:no_show`).where('status', '=', 'open').execute();
}

/**
 * A cancelled visit takes its time back only while the time is still free and the patient was not told: no visit
 * booked that day since the cancellation, the waitlist opening not yet offered, the cancellation notice still queued.
 * The day is locked (lockAppointment), so no booking slips in between.
 */
async function giveTimeBack(tx: Tx, a: Locked, bookedUpTo: number): Promise<void> {
    const later = await tx.selectFrom('appointments').select('id').where('clinic_id', '=', a.clinic_id).where('day', '=', a.day as never).where('id', '>', bookedUpTo).executeTakeFirst();
    const opening = await tx.selectFrom('waitlist_openings').select('status').where('appointment_id', '=', a.id).executeTakeFirst();
    if (later || (opening && opening.status !== 'open')) throw ValidationError.of('status', 'این وقت در این فاصله به کس دیگری داده شد؛ نوبت تازه بدهید.');
    const told = await tx.selectFrom('patient_notices').select('id').where('appointment_id', '=', a.id).where('kind', '=', 'cancelled').where('status', '!=', 'queued').executeTakeFirst();
    if (told) throw ValidationError.of('status', 'پیام لغو به بیمار رفته است؛ نوبت تازه بدهید.');
    // Deleted, not marked: the notice key is unique, so a later real cancellation could not be told otherwise.
    await tx.deleteFrom('patient_notices').where('appointment_id', '=', a.id).where('kind', '=', 'cancelled').execute();
    await tx.deleteFrom('waitlist_openings').where('appointment_id', '=', a.id).execute();
}
