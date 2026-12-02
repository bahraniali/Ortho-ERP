import type { Conn, Tx } from '../../db/index.js';
import { hhmm, jalaliLabel, localMinutes } from '../../lib/time.js';
import { queueVisitNotice } from '../messaging/notices.js';
import { policy } from '../policies/policies.js';
import { createTask } from '../tasks/tasks.js';
import { setStatus } from '../scheduling/transitions.js';

/**
 * How payment gates a visit. A visit type with a fee, booked by a patient, waits in
 * pending_payment until it is paid: at once ('immediate') or up to some hours before the visit
 * ('deadline'). Unpaid visits expire at their deadline (expireBookings). Staff bookings are
 * confirmed at once; reception records what the patient pays at the desk.
 */

export interface Gate {
    status: 'confirmed' | 'pending_payment';
    payment_due_at: Date | null;
}

export async function bookingGate(conn: Conn, clinicId: number, type: { id: number; fee: number }, startsAt: Date, now = new Date()): Promise<Gate> {
    if (!type.fee) return { status: 'confirmed', payment_due_at: null };
    const gate = await policy(clinicId, 'payment.gate', { appointmentTypeId: type.id }, conn);
    if (gate.mode === 'off') return { status: 'confirmed', payment_due_at: null };
    const hold = await policy(clinicId, 'booking.hold_minutes', { appointmentTypeId: type.id }, conn);
    const soonest = now.getTime() + hold * 60_000;
    const due = gate.mode === 'immediate' ? soonest : Math.max(soonest, startsAt.getTime() - gate.deadline_hours * 3600_000);
    return { status: 'pending_payment', payment_due_at: new Date(Math.min(due, startsAt.getTime())) };
}

/**
 * The fee of an appointment and what has been paid or sent for review against it. The fee is the one quoted at
 * booking when a treatment's consultation set it (decisions/0308), else the visit type's.
 */
export async function balance(conn: Conn, appointmentId: number) {
    const row = await conn
        .selectFrom('appointments as a')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.fee as quoted', 't.fee as typeFee'])
        .where('a.id', '=', appointmentId)
        .executeTakeFirstOrThrow();
    const a = { fee: Number(row.quoted ?? row.typeFee) };
    const rows = await conn.selectFrom('payments').select(['amount', 'status']).where('appointment_id', '=', appointmentId).where('status', 'in', ['paid', 'submitted']).execute();
    const paid = rows.filter((r) => r.status === 'paid').reduce((s, r) => s + r.amount, 0);
    const submitted = rows.filter((r) => r.status === 'submitted').reduce((s, r) => s + r.amount, 0);
    return { fee: a.fee, paid, submitted, due: Math.max(a.fee - paid, 0) };
}

/** Confirm a waiting visit once it is paid in full. Returns whether it is (now) confirmed. */
export async function settle(tx: Tx, appointment: { id: number; clinic_id: number; status: string }, actor: number | null, reason: string): Promise<boolean> {
    if (appointment.status === 'confirmed') return true;
    if (appointment.status !== 'pending_payment') return false;
    const b = await balance(tx, appointment.id);
    if (b.due > 0) {
        // Waiting for finance to check a card transfer: the deadline stops until they decide.
        if (b.submitted >= b.due) await tx.updateTable('appointments').set({ payment_due_at: null }).where('id', '=', appointment.id).execute();
        return false;
    }
    await setStatus(tx, appointment, 'confirmed', reason, actor);
    await queueVisitNotice(tx, appointment.id, 'payment_received');
    return true;
}

/** A moved visit keeps what was paid for the old one. */
export async function carryPayments(tx: Tx, from: { id: number; clinic_id: number }, toId: number, actor: number | null): Promise<void> {
    const moved = await tx.updateTable('payments').set({ appointment_id: toId }).where('appointment_id', '=', from.id).where('status', 'in', ['paid', 'submitted', 'pending']).executeTakeFirst();
    if (!Number(moved.numUpdatedRows)) return;
    const to = await tx.selectFrom('appointments').select(['id', 'clinic_id', 'status']).where('id', '=', toId).executeTakeFirstOrThrow();
    await settle(tx, to, actor, 'پرداخت نوبت قبلی');
}

/** A cancelled visit that was paid: finance decides on a refund or credit. */
export async function onPatientCancel(tx: Tx, a: { id: number; clinic_id: number; patient_id: number; day: string; starts_at: Date }, actor: number | null): Promise<void> {
    await tx.updateTable('payments').set({ status: 'cancelled' }).where('appointment_id', '=', a.id).where('status', '=', 'pending').execute();
    const b = await balance(tx, a.id);
    if (b.paid + b.submitted <= 0) return;
    await createTask(
        {
            clinicId: a.clinic_id,
            patientId: a.patient_id,
            role: 'finance',
            source: 'scheduling',
            title: 'نوبت پرداخت‌شده لغو شد: بازگشت وجه یا اعتبار',
            body: `نوبت ${jalaliLabel(a.day)} ساعت ${hhmm(localMinutes(a.starts_at))}، مبلغ ${Math.round((b.paid + b.submitted) / 10).toLocaleString('fa-IR')} تومان`,
            createdBy: actor,
        },
        tx,
    );
}
