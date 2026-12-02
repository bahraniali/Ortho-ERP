/**
 * Visits (phase 1 «روز ویزیت», decisions/0049): the patient's presence in the clinic, kept apart from
 * the appointment that booked the time. Checking in an appointment opens its visit; a walk-in or an
 * emergency opens a visit with no appointment.
 *
 * Guarantees:
 * - an appointment has at most one visit (unique key), opened at check-in or, when the clinic skips
 *   check-in, at «انجام شد», and closed with the appointment;
 * - a patient has at most one open visit a day, and a patient with a booked appointment today is
 *   checked in through it, not as a walk-in, so a day's visits are never counted twice;
 * - an emergency always carries its reason; every walk-in, emergency and hand-closed visit is audited.
 * Never: read or change another clinic's visits, patients or clinicians.
 */
import { sql } from 'kysely';
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { markConsulted } from '../crm/leads.js';
import { lockDays } from '../scheduling/transitions.js';
import { bookedOnline } from '../scheduling/types.js';
import { queueStamp } from './queue.js';
import { freeUnit } from './units.js';

export const VISIT_KINDS = { scheduled: 'با نوبت', walk_in: 'بدون نوبت', emergency: 'اورژانس' } as const;
export type VisitKind = keyof typeof VISIT_KINDS;

export const VISIT_STATUSES = { open: 'در مطب', done: 'تمام‌شده', cancelled: 'لغوشده' } as const;
export type VisitStatus = keyof typeof VISIT_STATUSES;

/** One row of a day's visits, as the «امروز» page shows it. */
export interface DayVisit {
    id: number;
    kind: VisitKind;
    kind_label: string;
    status: VisitStatus;
    status_label: string;
    patient: { id: number; name: string };
    appointment_id: number | null;
    type: string | null;
    clinician: string | null;
    reason: string | null;
    arrived_at: string;
    ended_at: string | null;
    /** The visit's appointment was booked online, in the patient app or on Ortho.ir (`bookedOnline`); false for a walk-in. */
    online: boolean;
    /**
     * The appointment's own short note (plain text the desk wrote at booking), shown in the row so nobody opens the
     * appointment to read it. Never the patient's sealed notes. Null for a walk-in.
     */
    note: string | null;
    /** The unit the visit sits on now (decisions/0050); null while waiting or after it ends. */
    unit: { id: number; name: string; seated_at: string } | null;
}

/**
 * Open the visit of an appointment the patient arrived for. Called inside the appointment's own
 * transaction (check-in, or «انجام شد» without a check-in); a second call is a no-op.
 * Inputs: the locked appointment row and the acting user. Result: none. No audit of its own: the
 * appointment's status change is audited by the caller.
 */
export async function openForAppointment(tx: Tx, a: { id: number; clinic_id: number; patient_id: number; clinician_id: number | null }, actor: number | null): Promise<void> {
    const now = new Date();
    await tx
        .insertInto('visits')
        .ignore()
        .values({ clinic_id: a.clinic_id, patient_id: a.patient_id, appointment_id: a.id, kind: 'scheduled', day: localDate(now), clinician_id: a.clinician_id, arrived_at: now, created_by: actor })
        .execute();
}

/**
 * Close the open visit of an appointment: `done` when the appointment is completed, `cancelled` when
 * the clinic cancels it after check-in. An appointment without an open visit is left alone (one
 * checked in before visits existed). Frees the visit's unit. No audit of its own, as for openForAppointment.
 */
export async function closeForAppointment(tx: Tx, appointmentId: number, status: Exclude<VisitStatus, 'open'>, reason: string | null, actor: number | null): Promise<void> {
    const v = await tx.selectFrom('visits').select(['id', 'clinic_id', 'patient_id']).where('appointment_id', '=', appointmentId).where('status', '=', 'open').forUpdate().executeTakeFirst();
    if (!v) return;
    await tx.updateTable('visits').set({ status, ended_at: new Date(), end_reason: reason?.slice(0, 300) ?? null, updated_at: new Date() }).where('id', '=', v.id).execute();
    await freeUnit(tx, v.id, actor);
    // A consultee who was seen, or a lead's booked consultation, moves the enquiry to «مشاوره شد» (decisions/0137, 0233).
    if (status === 'done') await markConsulted(tx, v.clinic_id, v.patient_id, actor, appointmentId);
}

const walkInSchema = z.object({
    patient_id: z.coerce.number().int().positive(),
    kind: z.enum(['walk_in', 'emergency']),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    reason: z.string().trim().max(300).nullable().optional(),
});

/**
 * A patient arrives without an appointment: a walk-in, or an emergency (a broken bracket, a poking
 * wire). Inputs: patient_id, kind, optional clinician_id, reason (required for an emergency).
 * Result: the new visit's id. Throws ValidationError 'patient_id' (not this clinic's patient, already
 * in the clinic today, or booked today: check that appointment in instead), 'clinician_id' (not an
 * active clinician here), 'reason' (an emergency without one). Side effects: audit `visit.started`.
 */
export async function startWalkIn(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const i = parse(walkInSchema, input);
    const reason = i.reason?.trim() || null;
    // An emergency is seen out of turn; the reason is what lets the doctor and the audit judge that.
    if (i.kind === 'emergency' && !reason) throw ValidationError.of('reason', 'علت اورژانس را بنویسید.');
    const patient = await db().selectFrom('patients').select('id').where('id', '=', i.patient_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw ValidationError.of('patient_id', 'بیمار پیدا نشد.');
    if (i.clinician_id) await assertClinician(clinicId, i.clinician_id);
    const day = localDate();
    const id = await transaction(async (tx) => {
        // The day lock serialises two desks admitting the same patient at once.
        await lockDays(tx, clinicId, [day]);
        await assertNotInClinic(tx, clinicId, i.patient_id, day);
        const r = await tx
            .insertInto('visits')
            .values({ clinic_id: clinicId, patient_id: i.patient_id, kind: i.kind, day, clinician_id: i.clinician_id ?? null, reason, arrived_at: new Date(), created_by: user.id })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    });
    await audit('visit.started', { type: 'visit', id }, { kind: i.kind, reason });
    return id;
}

/**
 * Close a walk-in or emergency visit by hand: done, or cancelled with a reason (the patient left
 * before being seen). A visit that came from an appointment closes through that appointment.
 * Throws HttpError 404 (not this clinic's visit), ValidationError 'visit' (already closed, or
 * an appointment's visit), 'reason' (cancel without one). Side effects: frees its unit; audit `visit.ended`.
 */
export async function endVisit(user: AuthUser, id: number, input: { cancel?: boolean; reason?: string | null }): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const reason = input.reason?.trim() || null;
    if (input.cancel && !reason) throw ValidationError.of('reason', 'دلیل لغو را بنویسید.');
    const status = input.cancel ? 'cancelled' : 'done';
    await transaction(async (tx) => {
        const v = await tx.selectFrom('visits').select(['id', 'status', 'appointment_id', 'patient_id']).where('id', '=', id).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!v) throw new HttpError(404);
        if (v.appointment_id) throw ValidationError.of('visit', 'این ویزیت از روی نوبتش بسته می‌شود.');
        if (v.status !== 'open') throw ValidationError.of('visit', 'این ویزیت قبلاً بسته شده است.');
        await tx.updateTable('visits').set({ status, ended_at: new Date(), end_reason: reason, updated_at: new Date() }).where('id', '=', id).execute();
        await freeUnit(tx, id, user.id);
        if (status === 'done') await markConsulted(tx, clinicId, v.patient_id, user.id);
        await audit('visit.ended', { type: 'visit', id }, { status, reason }, tx);
    });
}

/** Every visit of a clinic day, earliest arrival first. No side effects. */
export async function dayVisits(clinicId: number, day: IsoDate, conn: Conn = db()): Promise<DayVisit[]> {
    const rows = await conn
        .selectFrom('visits as v')
        .innerJoin('patients as p', (j) => j.onRef('p.id', '=', 'v.patient_id').onRef('p.clinic_id', '=', 'v.clinic_id'))
        .leftJoin('appointments as a', (j) => j.onRef('a.id', '=', 'v.appointment_id').onRef('a.clinic_id', '=', 'v.clinic_id'))
        .leftJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .leftJoin('staff as s', (j) => j.onRef('s.id', '=', 'v.clinician_id').onRef('s.clinic_id', '=', 'v.clinic_id'))
        .leftJoin('users as u', 'u.id', 's.user_id')
        .leftJoin('unit_assignments as ua', (j) => j.onRef('ua.visit_id', '=', 'v.id').on('ua.released_at', 'is', null))
        .leftJoin('resources as r', 'r.id', 'ua.resource_id')
        .select(['v.id', 'v.kind', 'v.status', 'v.patient_id', 'p.first_name', 'p.last_name', 'v.appointment_id', 'a.source', 'a.note', 't.name as type', 'u.name as clinician', 'v.reason', 'v.arrived_at', 'v.ended_at', 'r.id as unit_id', 'r.name as unit_name', 'ua.seated_at'])
        .where('v.clinic_id', '=', clinicId)
        .where('v.day', '=', day)
        .orderBy('v.arrived_at')
        .orderBy('v.id')
        .execute();
    return rows.map((r) => ({
        id: r.id,
        kind: r.kind as VisitKind,
        kind_label: VISIT_KINDS[r.kind as VisitKind] ?? r.kind,
        status: r.status as VisitStatus,
        status_label: VISIT_STATUSES[r.status as VisitStatus] ?? r.status,
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() },
        appointment_id: r.appointment_id,
        online: bookedOnline(r.source),
        note: r.note || null,
        type: r.type,
        clinician: r.clinician,
        reason: r.reason,
        arrived_at: r.arrived_at.toISOString(),
        ended_at: r.ended_at?.toISOString() ?? null,
        unit: r.unit_id && r.seated_at ? { id: r.unit_id, name: r.unit_name ?? '', seated_at: r.seated_at.toISOString() } : null,
    }));
}

async function assertClinician(clinicId: number, staffId: number): Promise<void> {
    const s = await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).executeTakeFirst();
    if (!s) throw ValidationError.of('clinician_id', 'پزشک انتخاب‌شده در این مطب نیست.');
}

async function assertNotInClinic(tx: Tx, clinicId: number, patientId: number, day: IsoDate): Promise<void> {
    const open = await tx.selectFrom('visits').select('id').where('clinic_id', '=', clinicId).where('patient_id', '=', patientId).where('day', '=', day).where('status', '=', 'open').executeTakeFirst();
    if (open) throw ValidationError.of('patient_id', 'این بیمار همین حالا در مطب است.');
    const booked = await tx
        .selectFrom('appointments')
        .select('id')
        .where('clinic_id', '=', clinicId)
        .where('patient_id', '=', patientId)
        .where('day', '=', day)
        .where('status', 'in', ['confirmed', 'pending_payment', 'held'])
        .executeTakeFirst();
    if (booked) throw ValidationError.of('patient_id', 'این بیمار امروز نوبت دارد؛ از تقویم «پذیرش شد» بزنید.');
}

/**
 * A short fingerprint of everything «امروز» shows for a clinic day: the day's appointments and visits
 * every seating on a unit and every doctor call. It changes whenever one of them does, so desks poll this (one cheap
 * query each) and reload the board only on a change (decisions/0051). No side effects.
 */
export async function dayStamp(clinicId: number, day: IsoDate, conn: Conn = db()): Promise<string> {
    const since = zonedInstant(day, 0);
    const [a, v, u, q] = await Promise.all([
        // The status sums catch two changes inside one second, which updated_at (whole seconds) would not.
        conn.selectFrom('appointments').select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.max('updated_at').as('at'), sql<number>`SUM(CRC32(status))`.as('states')]).where('clinic_id', '=', clinicId).where('day', '=', day).executeTakeFirstOrThrow(),
        conn.selectFrom('visits').select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.max('updated_at').as('at'), sql<number>`SUM(CRC32(status))`.as('states')]).where('clinic_id', '=', clinicId).where('day', '=', day).executeTakeFirstOrThrow(),
        conn
            .selectFrom('unit_assignments')
            .select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.count('released_at').as('freed'), eb.fn.max('seated_at').as('seated'), eb.fn.max('released_at').as('released')])
            .where('clinic_id', '=', clinicId)
            .where('seated_at', '>=', since)
            .executeTakeFirstOrThrow(),
        queueStamp(clinicId, day, conn),
    ]);
    const t = (d: unknown) => (d ? new Date(d as Date).getTime() : 0);
    return [a.n, t(a.at), a.states ?? 0, v.n, t(v.at), v.states ?? 0, u.n, u.freed, t(u.seated), t(u.released), q].join('.');
}
