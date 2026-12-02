import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { changeStatus, completeVisit } from '../src/domain/scheduling/booking.js';
import { daySchedule } from '../src/domain/scheduling/calendar.js';
import { dayVisits, endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The visit day's first piece: visits apart from appointments (decisions/0049). */
describe('visits', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errors = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A confirmed appointment today; written directly, since today may be the clinic's day off. */
    const bookedToday = async (patient: number, extra: { source?: string; note?: string } = {}) => {
        const start = new Date(Date.now() + 3600_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1800_000), status: 'confirmed', ...extra })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const visitOf = (appointmentId: number) => db().selectFrom('visits').selectAll().where('appointment_id', '=', appointmentId).executeTakeFirst();

    it('opens a visit at check-in and closes it when the appointment is done', async () => {
        const reception = await w.user(w.reception);
        const id = await bookedToday(await w.patient());
        await changeStatus(reception, id, 'checked_in');
        expect(await visitOf(id)).toMatchObject({ kind: 'scheduled', status: 'open', clinician_id: w.clinicianStaffId, day: localDate() });
        await completeVisit(await w.user(w.owner), id);
        expect(await visitOf(id)).toMatchObject({ status: 'done', ended_at: expect.any(Date) });
    });

    it('records the visit of an appointment done without a check-in, and cancels it with the appointment', async () => {
        const done = await bookedToday(await w.patient());
        await completeVisit(await w.user(w.owner), done);
        expect(await visitOf(done)).toMatchObject({ status: 'done' });
        const reception = await w.user(w.reception);
        const left = await bookedToday(await w.patient());
        await changeStatus(reception, left, 'checked_in');
        await changeStatus(reception, left, 'cancelled_by_clinic', 'دستگاه خراب شد');
        expect(await visitOf(left)).toMatchObject({ status: 'cancelled', end_reason: 'دستگاه خراب شد' });
    });

    it('admits a walk-in and an emergency, the emergency only with its reason', async () => {
        const reception = await w.user(w.reception);
        const patient = await w.patient();
        expect((await errors(startWalkIn(reception, { patient_id: patient, kind: 'emergency' }))).reason).toBeTruthy();
        const id = await startWalkIn(reception, { patient_id: patient, kind: 'emergency', reason: 'سیم به لثه فرو رفته', clinician_id: w.clinicianStaffId });
        expect((await errors(startWalkIn(reception, { patient_id: patient, kind: 'walk_in' }))).patient_id).toMatch(/در مطب/);
        const today = await dayVisits(w.clinicId, localDate());
        expect(today.find((v) => v.id === id)).toMatchObject({ kind: 'emergency', kind_label: 'اورژانس', status: 'open', reason: 'سیم به لثه فرو رفته', appointment_id: null });
        const audit = await db().selectFrom('audit_logs').select('action').where('subject_type', '=', 'visit').where('subject_id', '=', id).execute();
        expect(audit.map((a) => a.action)).toEqual(['visit.started']);
    });

    it('sends a patient booked today through their appointment, not as a walk-in', async () => {
        const patient = await w.patient();
        await bookedToday(patient);
        expect((await errors(startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' }))).patient_id).toMatch(/نوبت دارد/);
    });

    it('refuses another clinic\'s patient or clinician', async () => {
        const other = await w.user(w.otherOwner, w.otherClinicId);
        expect((await errors(startWalkIn(other, { patient_id: await w.patient(), kind: 'walk_in' }))).patient_id).toBeTruthy();
        expect((await errors(startWalkIn(other, { patient_id: await w.patient(w.otherClinicId), kind: 'walk_in', clinician_id: w.clinicianStaffId }))).clinician_id).toBeTruthy();
    });

    it('closes a walk-in by hand, a cancel only with a reason, and an appointment\'s visit only through the appointment', async () => {
        const reception = await w.user(w.reception);
        const id = await startWalkIn(reception, { patient_id: await w.patient(), kind: 'walk_in' });
        expect((await errors(endVisit(reception, id, { cancel: true }))).reason).toBeTruthy();
        await endVisit(reception, id, { cancel: true, reason: 'منتظر نماند' });
        expect((await errors(endVisit(reception, id, {}))).visit).toMatch(/بسته/);
        const appointment = await bookedToday(await w.patient());
        await changeStatus(reception, appointment, 'checked_in');
        expect((await errors(endVisit(reception, (await visitOf(appointment))!.id, {}))).visit).toMatch(/نوبت/);
    });

    it('shows «امروز» with the expected appointments and the visits, and walk-ins through the desk', async () => {
        const desk = await w.as(w.reception);
        const patient = await w.patient();
        expect((await desk.post('/visits', { patient_id: patient, kind: 'walk_in' })).status).toBe(303);
        const page = await desk.page('/today');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('Today');
        expect(page.body.props.visits.some((v: { patient: { id: number } }) => v.patient.id === patient)).toBe(true);
        expect(page.body.props.expected.every((a: { status: string }) => a.status === 'confirmed' || a.status === 'pending_payment')).toBe(true);
        expect((await (await w.as(w.finance)).post('/visits', { patient_id: patient, kind: 'walk_in' })).status).toBe(403);
    });

    it('marks online bookings (the patient app or Ortho.ir) and carries the appointment\'s own note, on «امروز» and the calendar', async () => {
        const reception = await w.user(w.reception);
        const fromOrtho = await bookedToday(await w.patient(), { source: 'ortho_ir', note: 'نوبت از ارتو' });
        const fromApp = await bookedToday(await w.patient(), { source: 'patient' });
        const fromDesk = await bookedToday(await w.patient(), { note: 'سیم شکسته؛ زمان بیشتر' });
        const schedule = await daySchedule(w.clinicId, localDate());
        const online = (id: number) => schedule.appointments.find((a) => a.id === id)?.online;
        expect([online(fromOrtho), online(fromApp), online(fromDesk)]).toEqual([true, true, false]);
        await changeStatus(reception, fromOrtho, 'checked_in');
        await changeStatus(reception, fromDesk, 'checked_in');
        const walkIn = await startWalkIn(reception, { patient_id: await w.patient(), kind: 'walk_in' });
        const visits = await dayVisits(w.clinicId, localDate());
        const visit = (appointmentId: number) => visits.find((v) => v.appointment_id === appointmentId);
        expect(visit(fromOrtho)).toMatchObject({ online: true, note: 'نوبت از ارتو' });
        expect(visit(fromDesk)).toMatchObject({ online: false, note: 'سیم شکسته؛ زمان بیشتر' });
        expect(visits.find((v) => v.id === walkIn)).toMatchObject({ online: false, note: null });
        // Clinic-scoped: another clinic's day shows none of these visits.
        expect((await dayVisits(w.otherClinicId, localDate())).some((v) => v.appointment_id === fromOrtho)).toBe(false);
    });
});
