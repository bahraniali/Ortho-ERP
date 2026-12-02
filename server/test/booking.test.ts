import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { availability } from '../src/domain/scheduling/availability.js';
import { bookAppointment, changeStatus, expireBookings, rescheduleAppointment } from '../src/domain/scheduling/booking.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { ValidationError } from '../src/lib/errors.js';
import { zonedInstant } from '../src/lib/time.js';
import { nextWeekday, World } from './world.js';

let w: World;
beforeAll(async () => {
    w = await World.build();
});

const errorOf = async (p: Promise<unknown>) => {
    const e = await p.then(() => null, (x) => x);
    expect(e).toBeInstanceOf(ValidationError);
    return (e as ValidationError).errors;
};

describe('booking', () => {
    it('gives one slot to exactly one of 50 simultaneous requests', async () => {
        const reception = await w.user(w.reception);
        const day = nextWeekday(0);
        const type = await w.typeId('consult');
        const patients = await Promise.all(Array.from({ length: 50 }, (_, i) => w.patient(w.clinicId, `p${i}`)));
        const results = await Promise.allSettled(patients.map((patient_id) => bookAppointment(reception, { patient_id, appointment_type_id: type, day, start: '09:00' })));
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(rejected.every((r) => r.reason instanceof ValidationError)).toBe(true);
        const n = await db().selectFrom('appointments').select((eb) => eb.fn.countAll<number>().as('n')).where('day', '=', day).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect(Number(n.n)).toBe(1);
    });

    it('enforces the bonding quota, and lets an allowed role pass it with a reason', async () => {
        const reception = await w.user(w.reception);
        const day = nextWeekday(1);
        const type = await w.typeId('bonding');
        const book = async (start: string, extra: object = {}) => bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: type, day, start, ...extra });
        await book('09:00');
        await book('11:45');
        // Two in the morning session already.
        expect((await errorOf(book('10:15'))).start).toMatch(/نوبت کاری/);
        await book('16:00');
        const full = await errorOf(book('18:00'));
        expect(full.start).toMatch(/سقف روزانه/);
        const avail = await availability(w.clinicId, type, day, day, { source: 'staff' });
        expect(avail[0].slots).toEqual([]);
        expect(avail[0].reasons[0].code).toBe('day_cap');
        const { id } = await book('18:00', { override_reason: 'بیمار از شهرستان' });
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'appointment.override').where('subject_id', '=', id).executeTakeFirstOrThrow();
        expect(readJson<{ kinds: string[] }>(audit.data, { kinds: [] }).kinds).toContain('capacity');

        // When the clinic takes capacity bypass away from reception, the reason is not enough.
        await setPolicy(w.clinicId, 'clinic', 0, 'override.roles', { capacity: ['owner'], clinical: ['owner', 'clinician'], document: ['owner'], payment: ['owner'] }, w.owner.id);
        expect((await errorOf(book('10:15', { override_reason: 'باز هم' }))).override_reason).toBeTruthy();
    });

    it('returns the same appointment for a repeated request', async () => {
        const reception = await w.user(w.reception);
        const input = { patient_id: await w.patient(), appointment_type_id: await w.typeId('consult'), day: nextWeekday(2), start: '10:00', idempotency_key: 'retry-key-0001' };
        const a = await bookAppointment(reception, input);
        const b = await bookAppointment(reception, input);
        expect(b).toEqual({ id: a.id, duplicate: true, warnings: [] });
    });

    it('refuses a patient booked twice at the same time and times outside working hours', async () => {
        const reception = await w.user(w.reception);
        const patient = await w.patient();
        const day = nextWeekday(2);
        await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('consult'), day, start: '16:00' });
        expect((await errorOf(bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('records'), day, start: '16:15' }))).start).toMatch(/بیمار/);
        expect((await errorOf(bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('records'), day, start: '14:00' }))).start).toMatch(/ساعت کاری/);
        // Thursday is not a working day in the starter week.
        expect((await errorOf(bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('records'), day: nextWeekday(4), start: '10:00' }))).start).toBeTruthy();
    });

    it('moves an appointment, keeping the history', async () => {
        const reception = await w.user(w.reception);
        const day = nextWeekday(3);
        const { id } = await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: await w.typeId('records'), day, start: '09:00' });
        const newId = await rescheduleAppointment(reception, id, { day, start: '09:15', reason: 'درخواست بیمار' });
        const [old, moved] = await Promise.all([
            db().selectFrom('appointments').select('status').where('id', '=', id).executeTakeFirstOrThrow(),
            db().selectFrom('appointments').select(['status', 'rescheduled_from_id', 'starts_at']).where('id', '=', newId).executeTakeFirstOrThrow(),
        ]);
        expect(old.status).toBe('cancelled_by_clinic');
        expect(moved).toMatchObject({ status: 'confirmed', rescheduled_from_id: id });
        expect(moved.starts_at.toISOString()).toBe(zonedInstant(day, 9 * 60 + 15).toISOString());
        expect((await errorOf(rescheduleAppointment(reception, id, { day, start: '10:00' }))).day).toBeTruthy();
    });

    it('records a no-show (with a follow-up task) only after the visit time', async () => {
        const reception = await w.user(w.reception);
        const patient = await w.patient();
        const { id } = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('records'), day: nextWeekday(3), start: '11:00' });
        expect((await errorOf(changeStatus(reception, id, 'no_show'))).status).toBeTruthy();
        await db().updateTable('appointments').set({ starts_at: new Date(Date.now() - 3600_000) }).where('id', '=', id).execute();
        await changeStatus(reception, id, 'no_show');
        const task = await db().selectFrom('tasks').select(['title', 'assignee_role']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(task).toMatchObject({ title: 'پیگیری عدم حضور بیمار', assignee_role: 'reception' });
        expect((await errorOf(changeStatus(reception, id, 'checked_in'))).status).toBeTruthy();
        expect((await errorOf(changeStatus(reception, id, 'cancelled_by_clinic'))).reason).toBeTruthy();
    });

    it('expires holds and unpaid bookings past their deadline', async () => {
        const patient = await w.patient();
        const type = await w.typeId('records');
        const past = new Date(Date.now() - 60_000);
        const base = { clinic_id: w.clinicId, patient_id: patient, appointment_type_id: type, day: nextWeekday(1, 14), starts_at: new Date(Date.now() + 14 * 86400_000), ends_at: new Date(Date.now() + 14 * 86400_000 + 1800_000) };
        const held = await db().insertInto('appointments').values({ ...base, status: 'held', hold_expires_at: past }).executeTakeFirstOrThrow();
        const unpaid = await db().insertInto('appointments').values({ ...base, status: 'pending_payment', payment_due_at: past }).executeTakeFirstOrThrow();
        expect(await expireBookings()).toBe(2);
        const rows = await db().selectFrom('appointments').select('status').where('id', 'in', [Number(held.insertId), Number(unpaid.insertId)]).execute();
        expect(rows.map((r) => r.status)).toEqual(['expired', 'expired']);
        expect(await expireBookings()).toBe(0);
    });
});
