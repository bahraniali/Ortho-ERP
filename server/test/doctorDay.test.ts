import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { doctorDay } from '../src/domain/clinical/doctorDay.js';
import { addAction, openSession, signSession } from '../src/domain/clinical/sessions.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «روز من», the doctor's own day (decisions/0062). */
describe('doctor day', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const book = async (minutes: number, status = 'confirmed') => {
        const patient = await w.patient();
        const start = new Date(Date.now() + minutes * 60_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1200_000), status })
            .executeTakeFirstOrThrow();
        return { patient, appointment: Number(r.insertId) };
    };

    it('lists the doctor\'s patients in time order with where each one is, and what waits for the signature', async () => {
        const later = await book(120);
        const cancelled = await book(60, 'cancelled_by_patient');
        const here = await book(30);
        await changeStatus(await w.user(w.reception), here.appointment, 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', here.appointment).executeTakeFirstOrThrow()).id;
        const session = await openSession(await w.user(w.assistant), visit, null);
        await addAction(await w.user(w.assistant), session, { code: 'note', details: { text: 'معاینهٔ اول' } });
        const walkIn = await w.patient();
        await startWalkIn(await w.user(w.reception), { patient_id: walkIn, kind: 'emergency', clinician_id: w.clinicianStaffId, reason: 'براکت کنده شده' });
        // An empty session opened by mistake does not wait for a signature.
        const emptyVisit = (await db().selectFrom('visits').select('id').where('patient_id', '=', walkIn).executeTakeFirstOrThrow()).id;
        await openSession(await w.user(w.owner), emptyVisit, null);

        const day = await doctorDay(w.clinicId, w.clinicianStaffId, localDate());
        const ids = day.rows.map((r) => r.patient.id);
        expect(ids).not.toContain(cancelled.patient);
        expect(ids.indexOf(here.patient)).toBeLessThan(ids.indexOf(later.patient));
        expect(day.rows.find((r) => r.patient.id === here.patient)).toMatchObject({ state: 'in_clinic', sessions: [{ id: session, status: 'draft' }] });
        expect(day.rows.find((r) => r.patient.id === later.patient)).toMatchObject({ state: 'expected', visit_id: null });
        expect(day.rows.find((r) => r.patient.id === walkIn)).toMatchObject({ state: 'in_clinic', reason: 'اورژانس' });
        expect(day.awaiting).toEqual([expect.objectContaining({ session_id: session, actions: 1, amending: false })]);

        await signSession(await w.user(w.owner), session, { version: (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version });
        expect((await doctorDay(w.clinicId, w.clinicianStaffId, localDate())).awaiting).toEqual([]);
    });

    it('is a clinician\'s own page', async () => {
        expect((await (await w.as(w.owner)).get('/my-day')).status).toBe(200);
        expect((await (await w.as(w.assistant)).get('/my-day')).status).toBe(403);
        expect((await (await w.as(w.reception)).get('/my-day')).status).toBe(403);
    });
});
