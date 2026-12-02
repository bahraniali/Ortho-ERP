/**
 * The doctor's queue (phase 1.4, decisions/0052): the assistant at a unit calls the doctor; a doctor
 * takes the call («شروع») and finishes it («تمام»); the patient stays on the unit and in the clinic.
 *
 * Guarantees:
 * - only a visit seated on a unit is called (the doctor must know where to go), one open call per
 *   visit (checked, and held by a unique key);
 * - the queue's order is fixed by rule: emergencies first, then by calling time, so every screen
 *   shows the same order;
 * - only a clinician takes a call, and a call asked of one doctor is that doctor's to take;
 * - freeing the unit or closing the visit withdraws its open call.
 * Never: call to or take another clinic's visits.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate, zonedInstant } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import type { AuthUser } from '../identity/users.js';
import { lockDays } from '../scheduling/transitions.js';

export const CALL_STATUSES = { waiting: 'منتظر پزشک', with_doctor: 'با پزشک', done: 'تمام', cancelled: 'پس گرفته شد' } as const;
export type CallStatus = keyof typeof CALL_STATUSES;

/** An open call as the queue shows it, in queue order. */
export interface QueueEntry {
    id: number;
    visit_id: number;
    status: 'waiting' | 'with_doctor';
    status_label: string;
    emergency: boolean;
    patient: { id: number; name: string };
    unit: string | null;
    note: string | null;
    /** The doctor asked for (staff id); null for whichever doctor is free. */
    clinician_id: number | null;
    clinician: string | null;
    /** The doctor who took the call (staff id and name). */
    doctor_id: number | null;
    doctor: string | null;
    called_at: string;
    started_at: string | null;
}

const callSchema = z.object({
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    note: z.string().trim().max(200).nullable().optional(),
});

/**
 * Call the doctor to a seated visit. Inputs: the visit id, optionally the doctor asked for (else the
 * visit's own doctor, else any) and a short note («سیم‌ها بسته شد»). Throws HttpError 404 (not this
 * clinic's visit), ValidationError 'visit' (closed, on no unit, or already calling), 'clinician_id'
 * (not an active clinician here). No audit: the call rows are the record.
 */
export async function callDoctor(user: AuthUser, visitId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const i = parse(callSchema, input ?? {});
    if (i.clinician_id) await assertClinician(clinicId, i.clinician_id);
    return transaction(async (tx) => {
        await lockDays(tx, clinicId, [localDate()]);
        const v = await tx.selectFrom('visits').select(['id', 'status', 'clinician_id']).where('id', '=', visitId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!v) throw new HttpError(404);
        if (v.status !== 'open') throw ValidationError.of('visit', 'این ویزیت بسته شده است.');
        const seated = await tx.selectFrom('unit_assignments').select('id').where('visit_id', '=', v.id).where('released_at', 'is', null).executeTakeFirst();
        if (!seated) throw ValidationError.of('visit', 'اول بیمار را روی یونیت بنشانید تا پزشک بداند کجا بیاید.');
        if (await openCall(tx, v.id)) throw ValidationError.of('visit', 'پزشک برای این بیمار صدا زده شده است.');
        const r = await tx
            .insertInto('queue_calls')
            .values({ clinic_id: clinicId, visit_id: v.id, clinician_id: i.clinician_id ?? v.clinician_id, note: i.note?.trim() || null, called_at: new Date(), called_by: user.id })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    });
}

/**
 * A doctor takes a waiting call. Throws HttpError 404 (not this clinic's call), ValidationError
 * 'call' (the person is not a clinician, the call is not waiting, or another doctor was asked for).
 */
export async function startCall(user: AuthUser, callId: number): Promise<void> {
    const doctor = clinicianOf(user);
    await transaction(async (tx) => {
        const c = await lockCall(tx, user.clinic!.clinicId, callId);
        if (c.status !== 'waiting') throw ValidationError.of('call', 'این صدا زدن دیگر منتظر نیست.');
        // A call asked of one doctor is theirs: another doctor taking it would leave the first one looking for the patient.
        if (c.clinician_id && c.clinician_id !== doctor) throw ValidationError.of('call', 'این بیمار پزشک دیگری را خواسته است.');
        await tx.updateTable('queue_calls').set({ status: 'with_doctor', started_at: new Date(), started_by: doctor }).where('id', '=', c.id).execute();
    });
}

/**
 * The doctor is done with this call; the patient stays on the unit for the assistant. Throws HttpError
 * 404, ValidationError 'call' (not with a doctor, or with another doctor).
 */
export async function finishCall(user: AuthUser, callId: number): Promise<void> {
    const doctor = clinicianOf(user);
    await transaction(async (tx) => {
        const c = await lockCall(tx, user.clinic!.clinicId, callId);
        if (c.status !== 'with_doctor') throw ValidationError.of('call', 'پزشک این بیمار را شروع نکرده است.');
        if (c.started_by !== doctor) throw ValidationError.of('call', 'این بیمار با پزشک دیگری است.');
        await tx.updateTable('queue_calls').set({ status: 'done', ended_at: new Date(), ended_by: user.id }).where('id', '=', c.id).execute();
    });
}

/** The assistant takes a waiting call back (called by mistake). Throws HttpError 404, ValidationError 'call'. */
export async function withdrawCall(user: AuthUser, callId: number): Promise<void> {
    await transaction(async (tx) => {
        const c = await lockCall(tx, user.clinic!.clinicId, callId);
        if (c.status !== 'waiting') throw ValidationError.of('call', 'پزشک این بیمار را شروع کرده است.');
        await tx.updateTable('queue_calls').set({ status: 'cancelled', ended_at: new Date(), ended_by: user.id }).where('id', '=', c.id).execute();
    });
}

/** Withdraw a visit's open call when its unit is freed or the visit closes; inside that transaction. */
export async function dropCall(tx: Tx, visitId: number, actor: number | null): Promise<void> {
    await tx.updateTable('queue_calls').set({ status: 'cancelled', ended_at: new Date(), ended_by: actor }).where('visit_id', '=', visitId).where('status', 'in', ['waiting', 'with_doctor']).execute();
}

/** The clinic's open calls in queue order: emergencies first, then by calling time. No side effects. */
export async function doctorQueue(clinicId: number, conn: Conn = db()): Promise<QueueEntry[]> {
    const rows = await conn
        .selectFrom('queue_calls as c')
        .innerJoin('visits as v', 'v.id', 'c.visit_id')
        .innerJoin('patients as p', 'p.id', 'v.patient_id')
        .leftJoin('unit_assignments as ua', (j) => j.onRef('ua.visit_id', '=', 'v.id').on('ua.released_at', 'is', null))
        .leftJoin('resources as r', 'r.id', 'ua.resource_id')
        .leftJoin('staff as asked', 'asked.id', 'c.clinician_id')
        .leftJoin('users as askedUser', 'askedUser.id', 'asked.user_id')
        .leftJoin('staff as took', 'took.id', 'c.started_by')
        .leftJoin('users as tookUser', 'tookUser.id', 'took.user_id')
        .select(['c.id', 'c.visit_id', 'c.status', 'v.kind', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'r.name as unit', 'c.note', 'c.clinician_id', 'askedUser.name as clinician', 'c.started_by', 'tookUser.name as doctor', 'c.called_at', 'c.started_at'])
        .where('c.clinic_id', '=', clinicId)
        .where('c.status', 'in', ['waiting', 'with_doctor'])
        .execute();
    // Emergencies first, then whoever has waited longest: one order on every screen (decisions/0052).
    rows.sort((a, b) => Number(b.kind === 'emergency') - Number(a.kind === 'emergency') || a.called_at.getTime() - b.called_at.getTime() || a.id - b.id);
    return rows.map((r) => ({
        id: r.id,
        visit_id: r.visit_id,
        status: r.status as QueueEntry['status'],
        status_label: CALL_STATUSES[r.status as CallStatus],
        emergency: r.kind === 'emergency',
        patient: { id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() },
        unit: r.unit,
        note: r.note,
        clinician_id: r.clinician_id,
        clinician: r.clinician,
        doctor_id: r.started_by,
        doctor: r.doctor,
        called_at: r.called_at.toISOString(),
        started_at: r.started_at?.toISOString() ?? null,
    }));
}

/** Part of the day's fingerprint (visits.ts `dayStamp`): the calls made today. */
export async function queueStamp(clinicId: number, day: string, conn: Conn = db()): Promise<string> {
    const q = await conn
        .selectFrom('queue_calls')
        .select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.count('started_at').as('started'), eb.fn.count('ended_at').as('ended')])
        .where('clinic_id', '=', clinicId)
        .where('called_at', '>=', zonedInstant(day, 0))
        .executeTakeFirstOrThrow();
    return `${q.n}.${q.started}.${q.ended}`;
}

function clinicianOf(user: AuthUser): number {
    // Seeing the patient is a doctor's act; the person must be marked as a clinician in «همکاران مطب».
    if (!user.clinic?.isClinician) throw ValidationError.of('call', 'فقط پزشک بیمار را از صف برمی‌دارد.');
    return user.clinic.staffId;
}

async function lockCall(tx: Tx, clinicId: number, callId: number) {
    const c = await tx.selectFrom('queue_calls').select(['id', 'status', 'clinician_id', 'started_by']).where('id', '=', callId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!c) throw new HttpError(404);
    return c;
}

function openCall(tx: Conn, visitId: number) {
    return tx.selectFrom('queue_calls').select('id').where('visit_id', '=', visitId).where('status', 'in', ['waiting', 'with_doctor']).forUpdate().executeTakeFirst();
}

async function assertClinician(clinicId: number, staffId: number): Promise<void> {
    const s = await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).executeTakeFirst();
    if (!s) throw ValidationError.of('clinician_id', 'پزشک انتخاب‌شده در این مطب نیست.');
}
