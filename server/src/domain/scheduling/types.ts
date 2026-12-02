/**
 * Appointment states and the moves between them. Every change goes through `transition` in
 * booking.ts, which checks this table and writes an appointment_events row.
 */
export const STATUSES = {
    held: 'نگه‌داشته‌شده',
    pending_payment: 'در انتظار پرداخت',
    confirmed: 'قطعی',
    checked_in: 'حاضر در مطب',
    completed: 'انجام‌شده',
    no_show: 'عدم حضور',
    cancelled_by_patient: 'لغو توسط بیمار',
    cancelled_by_clinic: 'لغو توسط مطب',
    expired: 'منقضی',
} as const;
export type Status = keyof typeof STATUSES;

/** States that take the slot: they count for overlaps and capacity. */
export const OCCUPYING: Status[] = ['held', 'pending_payment', 'confirmed', 'checked_in', 'completed', 'no_show'];
/** States still ahead of the visit (can be moved or cancelled). */
export const UPCOMING: Status[] = ['held', 'pending_payment', 'confirmed'];

export const TRANSITIONS: Record<Status, Status[]> = {
    held: ['pending_payment', 'confirmed', 'expired', 'cancelled_by_patient', 'cancelled_by_clinic'],
    pending_payment: ['confirmed', 'expired', 'cancelled_by_patient', 'cancelled_by_clinic'],
    confirmed: ['checked_in', 'completed', 'no_show', 'cancelled_by_patient', 'cancelled_by_clinic'],
    checked_in: ['completed', 'cancelled_by_clinic'],
    completed: [],
    no_show: [],
    cancelled_by_patient: [],
    cancelled_by_clinic: [],
    expired: [],
};

/**
 * Where an appointment came from that the desk calls «آنلاین»: the patient booked it themselves in the patient
 * app (`patient`) or on Ortho.ir (`ortho_ir`), rather than a person at the clinic (`staff`). Reception wants to
 * see these at a glance, since nobody here has spoken to the patient yet (owner's decision 2026-11-15).
 */
export const bookedOnline = (source: string | null | undefined): boolean => source === 'patient' || source === 'ortho_ir';

export const isStatus = (v: unknown): v is Status => typeof v === 'string' && v in STATUSES;
export const canMove = (from: string, to: Status) => isStatus(from) && TRANSITIONS[from].includes(to);
