/**
 * The booking lock (phase 4.6, decisions/0078): a patient with an installment overdue by more than
 * the clinic's grace days (policy `payment.overdue_lock`, block after 7 by default) gets no NEW visit
 * until it is paid; inside the grace days, or when the clinic chose «فقط یادآوری کن», they are only warned.
 *
 * Rules: only new bookings stop; a visit already booked, moved or checked in is never touched; an
 * emergency visit (appointment type `emergency`, or any type whose policy is off) is never locked, nor
 * a walk-in or emergency visit opened at the desk; staff may book anyway with a reason when their
 * role may pass payment rules (`override.roles.payment`), recorded as `appointment.override`. The
 * patient sees what to pay and pays it from the app («پرداخت برای نوبت»).
 * Never: cancel or move a visit, or charge anything by itself.
 */
import type { Conn } from '../../db/index.js';
import { addDays, jalaliLabel, localDate } from '../../lib/time.js';
import { policy } from '../policies/policies.js';
import { installmentsCovered } from './plans.js';

/** The appointment type that is never locked, whatever the policy says (owner's decision 2026-10-27). */
const EMERGENCY_CODE = 'emergency';

/** Overdue installments and their sum; `block` when a new booking stops, `warn` when it only warns. */
export interface BookingLock {
    level: 'warn' | 'block';
    grace_days: number;
    amount: number;
    installments: Array<{ id: number; seq: number; due_on: string; remaining: number; plan: string }>;
}

/**
 * The lock on a new booking of `type` (null: the patient in general) for this patient, or null when
 * nothing is overdue or the policy is off. `today`: the clinic's day (tests pass one).
 */
export async function bookingLock(conn: Conn, clinicId: number, patientId: number, type: { id: number; code: string } | null, today = localDate()): Promise<BookingLock | null> {
    if (type?.code === EMERGENCY_CODE) return null;
    const rule = await policy(clinicId, 'payment.overdue_lock', { appointmentTypeId: type?.id ?? null }, conn);
    if (rule.mode === 'off') return null;
    const rows = await conn
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as p', 'p.id', 'i.plan_id')
        .leftJoin(installmentsCovered(), (j) => j.onRef('pay.installment_id', '=', 'i.id'))
        .select(['i.id', 'i.seq', 'i.due_on', 'i.amount', 'pay.paid', 'p.title'])
        .where('i.clinic_id', '=', clinicId)
        .where('p.patient_id', '=', patientId)
        .where('p.status', '=', 'active')
        .where('i.due_on', '<', today)
        .orderBy('i.due_on')
        .execute();
    const late = rows.map((r) => ({ id: r.id, seq: r.seq, due_on: r.due_on, remaining: r.amount - Number(r.paid ?? 0), plan: r.title })).filter((r) => r.remaining > 0);
    if (!late.length) return null;
    const pastGrace = late[0].due_on < addDays(today, -rule.grace_days);
    return { level: rule.mode === 'block' && pastGrace ? 'block' : 'warn', grace_days: rule.grace_days, amount: late.reduce((n, r) => n + r.remaining, 0), installments: late };
}

/** The lock in words, for the desk and the patient. Amounts in rials shown as tomans (the app's unit). */
export function lockMessage(lock: BookingLock): string {
    const oldest = lock.installments[0];
    const owed = `قسط ${oldest.seq} «${oldest.plan}» از ${jalaliLabel(oldest.due_on)} پرداخت نشده است (معوق: ${Math.round(lock.amount / 10).toLocaleString('fa-IR')} تومان).`;
    return lock.level === 'block' ? `${owed} تا پرداخت آن نوبت تازه گرفته نمی‌شود.` : owed;
}
