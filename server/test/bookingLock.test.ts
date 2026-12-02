import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { bookingLock } from '../src/domain/payments/bookingLock.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { bookAppointment, bookAsPatient, rescheduleAppointment } from '../src/domain/scheduling/booking.js';
import { signAppToken } from '../src/http/appApi.js';
import { addDays, localDate } from '../src/lib/time.js';
import { ValidationError } from '../src/lib/errors.js';
import { nextWeekday, World } from './world.js';

/** No new visit while an installment is overdue past the grace days; emergencies free (decisions/0078). */
describe('the booking lock', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A patient with one installment due `daysAgo` days ago and unpaid. */
    const owing = async (daysAgo: number, mobile = '09351112233') => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ mobile }).where('id', '=', patient).execute();
        await (await w.as(w.reception)).post(`/patients/${patient}/plans`, { title: 'ثابت', total: 20_000_000, count: 2, first_due_on: addDays(localDate(), -daysAgo) });
        return patient;
    };

    it('warns inside the grace days and blocks after them; a paid installment lifts it', async () => {
        expect(await bookingLock(db(), w.clinicId, await owing(3), null)).toMatchObject({ level: 'warn', amount: 10_000_000 });
        const patient = await owing(10);
        expect(await bookingLock(db(), w.clinicId, patient, null)).toMatchObject({ level: 'block', grace_days: 7, amount: 10_000_000 });
        const [first] = await db().selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select('i.id').where('p.patient_id', '=', patient).orderBy('i.seq').execute();
        expect((await (await w.as(w.reception)).post(`/installments/${first.id}/payments`, { amount: 10_000_000, method: 'cash' })).status).toBe(303);
        expect(await bookingLock(db(), w.clinicId, patient, null)).toBeNull();
    });

    it('stops a new booking, lets staff book with a reason and an emergency without one, never touches a move', async () => {
        const reception = await w.user(w.reception);
        const day = nextWeekday(2, 5);
        const adjustment = await w.typeId('adjustment');
        const patient = await owing(30);
        const errors = await errorsOf(bookAppointment(reception, { patient_id: patient, appointment_type_id: adjustment, day, start: '10:00' }));
        expect(errors.override_reason).toContain('نوبت تازه گرفته نمی‌شود');
        const booked = await bookAppointment(reception, { patient_id: patient, appointment_type_id: adjustment, day, start: '10:00', override_reason: 'قول پرداخت فردا' });
        const audit = await db().selectFrom('audit_logs').select('data').where('action', '=', 'appointment.override').where('subject_id', '=', booked.id).executeTakeFirstOrThrow();
        expect(JSON.stringify(audit.data)).toContain('payment');
        expect((await bookAppointment(reception, { patient_id: patient, appointment_type_id: await w.typeId('emergency'), day, start: '12:00' })).duplicate).toBe(false);
        expect(await rescheduleAppointment(reception, booked.id, { day, start: '11:00' })).toBeGreaterThan(0);
        // The patient booking for themselves is refused with what to pay.
        expect((await errorsOf(bookAsPatient({ kind: 'patient', clinicId: w.clinicId, mobile: '09351112233' }, { patient_id: patient, appointment_type_id: adjustment, day: nextWeekday(3, 5), start: '10:00' }))).start).toContain('پرداخت برای نوبت');
    });

    it('follows the clinic: off, warn only, or another grace', async () => {
        const patient = await owing(10);
        await setPolicy(w.clinicId, 'clinic', 0, 'payment.overdue_lock', { mode: 'block', grace_days: 14 }, w.owner.id);
        expect((await bookingLock(db(), w.clinicId, patient, null))?.level).toBe('warn');
        await setPolicy(w.clinicId, 'clinic', 0, 'payment.overdue_lock', { mode: 'off', grace_days: 7 }, w.owner.id);
        expect(await bookingLock(db(), w.clinicId, patient, null)).toBeNull();
        await setPolicy(w.clinicId, 'clinic', 0, 'payment.overdue_lock', { mode: 'block', grace_days: 7 }, w.owner.id);
    });

    it('shows the lock in the app and on the patient page, and «پرداخت برای نوبت» opens the oldest one', async () => {
        const patient = await owing(20, '09351234567');
        await db().updateTable('patients').set({ app_account_id: 601 }).where('id', '=', patient).execute();
        const auth = `Bearer ${signAppToken({ clinic_id: w.clinicId, account_id: 601, mobile: '09351234567' }, 'test-lab-secret')}`;
        const home = await request(w.app).get('/api/app/v1/home').set('Authorization', auth);
        expect(home.body.booking_lock).toMatchObject({ level: 'block', amount: 10_000_000 });
        const pay = await request(w.app).post('/api/app/v1/booking-lock/pay').set('Authorization', auth).send({ return_url: 'http://127.0.0.1:3200/app/clinic' });
        expect(pay.status).toBe(200);
        expect(pay.body.url).toBeTruthy();
        expect((await (await w.as(w.reception)).page(`/patients/${patient}`)).body.props.booking_lock).toMatchObject({ level: 'block' });
    });
});
