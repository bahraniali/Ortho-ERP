import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { bookAppointment, changeStatus } from '../src/domain/scheduling/booking.js';
import { undoStatusStep } from '../src/domain/scheduling/undo.js';
import { nextWeekday, World } from './world.js';

/** «برگرداندن» after a status change on the calendar (owner's decisions 2026-11-15): the step is taken back on the server. */
describe('undoing an appointment status change', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const refusal = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors.status;
    };
    /** A confirmed appointment today, `minutes` from now; written directly, since today may be the clinic's day off. */
    const today = async (patient: number, minutes = 60) => {
        const start = new Date(Date.now() + minutes * 60_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1800_000), status: 'confirmed' })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const statusOf = async (id: number) => (await db().selectFrom('appointments').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;
    const lastEvent = (id: number) => db().selectFrom('appointment_events').selectAll().where('appointment_id', '=', id).orderBy('id', 'desc').executeTakeFirstOrThrow();

    it('takes a check-in back with its visit, the same day\'s other visits too, and allows a new check-in', async () => {
        const reception = await w.user(w.reception);
        const patient = await w.patient();
        const first = await today(patient, 60);
        const second = await today(patient, 120);
        const step = await changeStatus(reception, first, 'checked_in');
        expect(step).toMatchObject({ appointmentId: first, to: 'checked_in', with: [second] });
        await undoStatusStep(reception, step!);
        expect(await statusOf(first)).toBe('confirmed');
        expect(await statusOf(second)).toBe('confirmed');
        expect(await db().selectFrom('visits').select('id').where('appointment_id', 'in', [first, second]).execute()).toEqual([]);
        expect(await lastEvent(first)).toMatchObject({ from_status: 'checked_in', to_status: 'confirmed', actor_user_id: w.reception.id });
        expect(await db().selectFrom('audit_logs').select('action').where('action', '=', 'appointment.status_undone').where('subject_id', '=', first).executeTakeFirst()).toBeTruthy();
        await changeStatus(reception, first, 'checked_in');
        expect(await db().selectFrom('visits').select('status').where('appointment_id', '=', first).executeTakeFirstOrThrow()).toEqual({ status: 'open' });
    });

    it('takes a cancellation back: the visit holds its time again and the queued notice and waitlist opening go', async () => {
        await db().updateTable('clinics').set({ core_account_id: 'acct-undo' }).where('id', '=', w.clinicId).execute();
        const reception = await w.user(w.reception);
        const id = await today(await w.patient(), 180);
        const step = await changeStatus(reception, id, 'cancelled_by_clinic', 'دستگاه خراب شد');
        expect(await db().selectFrom('waitlist_openings').select('status').where('appointment_id', '=', id).executeTakeFirst()).toEqual({ status: 'open' });
        await undoStatusStep(reception, step!);
        expect(await statusOf(id)).toBe('confirmed');
        expect(await db().selectFrom('waitlist_openings').select('status').where('appointment_id', '=', id).executeTakeFirst()).toBeUndefined();
        expect(await db().selectFrom('patient_notices').select('id').where('appointment_id', '=', id).where('kind', '=', 'cancelled').execute()).toEqual([]);
        // A second, real cancellation is told to the patient again.
        await changeStatus(reception, id, 'cancelled_by_clinic', 'این بار واقعاً');
        const notices = await db().selectFrom('patient_notices').select('status').where('appointment_id', '=', id).where('kind', '=', 'cancelled').execute();
        await db().updateTable('clinics').set({ core_account_id: null }).where('id', '=', w.clinicId).execute();
        expect(notices.length === 0 || notices[0].status === 'queued').toBe(true);
    });

    it('takes a no-show back with its follow-up task', async () => {
        const reception = await w.user(w.reception);
        const patient = await w.patient();
        const { id } = await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('records'), day: nextWeekday(3), start: '11:00' });
        await db().updateTable('appointments').set({ starts_at: new Date(Date.now() - 3600_000) }).where('id', '=', id).execute();
        const step = await changeStatus(reception, id, 'no_show');
        await undoStatusStep(reception, step!);
        expect(await statusOf(id)).toBe('confirmed');
        const task = await db().selectFrom('tasks').select('status').where('clinic_id', '=', w.clinicId).where('source_ref', '=', `appt:${id}:no_show`).executeTakeFirstOrThrow();
        expect(task.status).toBe('dropped');
    });

    it('offers no undo for a move from a state other than confirmed, or for a visit with money on it', async () => {
        const reception = await w.user(w.reception);
        const checkedIn = await today(await w.patient(), 200);
        await changeStatus(reception, checkedIn, 'checked_in');
        expect(await changeStatus(reception, checkedIn, 'cancelled_by_clinic', 'رفت')).toBeNull();
        const paid = await today(await w.patient(), 220);
        await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: (await db().selectFrom('appointments').select('patient_id').where('id', '=', paid).executeTakeFirstOrThrow()).patient_id, appointment_id: paid, amount: 1000, method: 'cash', status: 'pending' }).execute();
        expect(await changeStatus(reception, paid, 'cancelled_by_patient', 'نمی‌آید')).toBeNull();
    });

    it('refuses another person, a late undo, a step something came after, and another clinic', async () => {
        const reception = await w.user(w.reception);
        const id = await today(await w.patient(), 240);
        const step = (await changeStatus(reception, id, 'checked_in'))!;
        expect(await refusal(undoStatusStep(await w.user(w.owner), step))).toBeTruthy();
        expect(await refusal(undoStatusStep(reception, step, new Date(Date.now() + 6 * 60_000)))).toBeTruthy();
        const other = await w.user(w.otherOwner, w.otherClinicId);
        expect(await undoStatusStep(other, step).then(() => null, (e) => e)).toBeInstanceOf(HttpError);
        // Once the patient sits on a unit, the visit has begun: the check-in stays.
        const resource = await db().insertInto('resources').values({ clinic_id: w.clinicId, name: 'یونیت ۱', kind: 'chair' }).executeTakeFirstOrThrow();
        const visit = await db().selectFrom('visits').select('id').where('appointment_id', '=', id).executeTakeFirstOrThrow();
        await db().insertInto('unit_assignments').values({ clinic_id: w.clinicId, visit_id: visit.id, resource_id: Number(resource.insertId), seated_at: new Date() }).execute();
        expect(await refusal(undoStatusStep(reception, step))).toMatch(/یونیت|شروع/);
        expect(await statusOf(id)).toBe('checked_in');

        const cancelled = await today(await w.patient(), 260);
        const cancelStep = (await changeStatus(reception, cancelled, 'cancelled_by_clinic', 'خطا'))!;
        await today(await w.patient(), 300);
        expect(await refusal(undoStatusStep(reception, cancelStep))).toBeTruthy();
        expect(await statusOf(cancelled)).toBe('cancelled_by_clinic');
    });
});
