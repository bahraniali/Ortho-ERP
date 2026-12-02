/**
 * Day locks and status changes shared by booking and payments. Every change to a clinic day
 * first locks that day's booking_days row; every status change writes an appointment_events row.
 */
import { db, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import type { IsoDate } from '../../lib/time.js';
import { canMove, OCCUPYING, STATUSES, type Status } from './types.js';
import { emit, type EventType } from '../events/events.js';
import { chargeVisit } from '../payments/ledger.js';

const FREEING: Status[] = ['cancelled_by_patient', 'cancelled_by_clinic', 'expired'];


/** Create the lock rows on their own (autocommit) before a transaction needs them. */
export async function ensureDays(clinicId: number, days: IsoDate[]): Promise<void> {
    await db().insertInto('booking_days').ignore().values([...new Set(days)].map((day) => ({ clinic_id: clinicId, day }))).execute();
}

/** Lock clinic days in date order. A missing row is created here too (callers usually ensured it already). */
export async function lockDays(tx: Tx, clinicId: number, days: IsoDate[]): Promise<void> {
    for (const day of [...new Set(days)].sort()) {
        const row = await tx.selectFrom('booking_days').select('day').where('clinic_id', '=', clinicId).where('day', '=', day).forUpdate().executeTakeFirst();
        if (!row) {
            await tx.insertInto('booking_days').ignore().values({ clinic_id: clinicId, day }).execute();
            await tx.selectFrom('booking_days').select('day').where('clinic_id', '=', clinicId).where('day', '=', day).forUpdate().execute();
        }
    }
}

export async function logEvent(tx: Conn, clinicId: number, appointmentId: number, from: string | null, to: string, reason: string | null, actor: number | null) {
    await tx.insertInto('appointment_events').values({ clinic_id: clinicId, appointment_id: appointmentId, from_status: from, to_status: to, reason: reason?.slice(0, 300) ?? null, actor_user_id: actor }).execute();
}

/** The appointment, its day locked and the row held for update. */
export async function lockAppointment(tx: Tx, clinicId: number, id: number) {
    const a = await tx.selectFrom('appointments').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!a) throw new HttpError(404);
    await lockDays(tx, clinicId, [a.day]);
    return tx.selectFrom('appointments').selectAll().where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
}

/**
 * Move an appointment to `to` when the state table allows it, with its event row. A visit that
 * gives up its time (cancelled or expired) also leaves a waitlist opening; a visit that is done owes
 * its fee. Throws ValidationError for a move the table forbids. Side effects: the event row, the
 * waitlist opening, the fee's ledger charge (`appointment:<id>`), the domain event.
 */
export async function setStatus(tx: Tx, a: { id: number; clinic_id: number; status: string }, to: Status, reason: string | null, actor: number | null): Promise<void> {
    if (!canMove(a.status, to)) throw ValidationError.of('status', `نوبت «${STATUSES[a.status as Status] ?? a.status}» را نمی‌توان «${STATUSES[to]}» کرد.`);
    await tx.updateTable('appointments').set({ status: to, updated_at: new Date(), ...(to === 'confirmed' ? { payment_due_at: null, hold_expires_at: null } : {}) }).where('id', '=', a.id).execute();
    await logEvent(tx, a.clinic_id, a.id, a.status, to, reason, actor);
    // The fee is owed once the visit happened, whichever way it was closed: «انجام شد» on the calendar, or the
    // doctor's signature of a visit left at «حاضر در مطب», which never charged it (owner's review 2026-11-10,
    // decisions/0303). The charge's ref `appointment:<id>` is written once, so a second call adds nothing.
    if (to === 'completed') await chargeVisit(tx, await tx.selectFrom('appointments').select(['id', 'clinic_id', 'patient_id', 'appointment_type_id']).where('id', '=', a.id).executeTakeFirstOrThrow(), actor);
    // A visit that let go of its time leaves an opening the waitlist may fill (waitlist.ts decides).
    if (FREEING.includes(to) && OCCUPYING.includes(a.status as Status)) await tx.insertInto('waitlist_openings').ignore().values({ appointment_id: a.id, clinic_id: a.clinic_id }).execute();
    await announce(tx, a.id, to, actor);
}

/** The status changes other modules react to (decisions/0266); the rest stay in appointment_events only. */
const ANNOUNCED: Partial<Record<Status, EventType>> = { no_show: 'appointment.missed', cancelled_by_clinic: 'appointment.cancelled', cancelled_by_patient: 'appointment.cancelled', completed: 'appointment.completed' };

async function announce(tx: Tx, id: number, to: Status, actor: number | null): Promise<void> {
    const type = ANNOUNCED[to];
    if (!type) return;
    const a = await tx.selectFrom('appointments as a').innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id').select(['a.clinic_id', 'a.patient_id', 'a.day', 'a.stage_instance_id', 't.code']).where('a.id', '=', id).executeTakeFirstOrThrow();
    const payload = { appointment_type: a.code, day: a.day, stage_instance_id: a.stage_instance_id, ...(type === 'appointment.cancelled' ? { status: to } : {}) };
    await emit(tx, { clinicId: a.clinic_id, type, subjectId: id, patientId: a.patient_id, payload, actorId: actor });
}
