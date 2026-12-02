import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { startTreatment } from '../src/domain/services/store.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { checkOut, nextBooking } from '../src/domain/visits/checkout.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Check-out and the next visit's three suggestions (decisions/0053). */
describe('check-out', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    /** A patient at the monthly visit, checked in today for it; returns the visit id and the stage. */
    const atMonthlyVisit = async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        const stage = await w.openStage(patient);
        expect(stage.stage_key).toBe('adjustment');
        const start = new Date(Date.now() + 600_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, stage_instance_id: stage.id, appointment_type_id: await w.typeId('adjustment'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1200_000), status: 'confirmed' })
            .executeTakeFirstOrThrow();
        await changeStatus(await w.user(w.reception), Number(r.insertId), 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        return { patient, visit };
    };

    it('checks an appointment\'s visit out through the stage, then offers three days in the next window', async () => {
        const { patient, visit } = await atMonthlyVisit();
        const errorsOf = async (p: Promise<unknown>) => {
            const e = await p.then(() => null, (x) => x);
            expect(e).toBeInstanceOf(ValidationError);
            return (e as ValidationError).errors;
        };
        expect((await errorsOf(checkOut(await w.user(w.reception), visit, { outcome: 'continue' }))).visit).toMatch(/پزشک/);
        const doctor = await w.user(w.owner);
        await checkOut(doctor, visit, { outcome: 'continue' });
        expect((await db().selectFrom('visits').select('status').where('id', '=', visit).executeTakeFirstOrThrow()).status).toBe('done');
        const next = await nextBooking(w.clinicId, visit);
        expect(next.stage).toMatchObject({ label: 'ویزیت ماهانه', window: { from: expect.any(String), to: expect.any(String) } });
        expect(next.suggestions).toHaveLength(3);
        expect(new Set(next.suggestions.map((s) => s.day)).size).toBe(3);
        for (const s of next.suggestions) {
            expect(s.day >= next.stage!.window!.from && s.day <= next.stage!.window!.to!).toBe(true);
            expect(s.clinician_id).toBe(w.clinicianStaffId);
        }
        const pick = next.suggestions[1];
        const booked = await (await w.as(w.reception)).post('/appointments', { patient_id: patient, appointment_type_id: await w.typeId('adjustment'), stage_instance_id: next.stage!.stage_instance_id, day: pick.day, start: pick.start, clinician_id: pick.clinician_id });
        expect(booked.status, JSON.stringify(booked.body)).toBe(303);
        expect((await nextBooking(w.clinicId, visit)).stage).toBeNull();
    });

    it('closes a walk-in as done, with nothing to book for a patient without a treatment', async () => {
        const reception = await w.user(w.reception);
        const visit = await startWalkIn(reception, { patient_id: await w.patient(), kind: 'walk_in' });
        await checkOut(reception, visit, {});
        expect((await db().selectFrom('visits').select('status').where('id', '=', visit).executeTakeFirstOrThrow()).status).toBe('done');
        expect(await nextBooking(w.clinicId, visit)).toMatchObject({ stage: null, suggestions: [] });
    });

    it('checks out from «امروز» for those with stages.work, and serves the suggestions as JSON', async () => {
        const { visit } = await atMonthlyVisit();
        expect((await (await w.as(w.finance)).post(`/visits/${visit}/checkout`, { outcome: 'continue' })).status).toBe(403);
        expect((await (await w.as(w.assistant)).post(`/visits/${visit}/checkout`, { outcome: 'continue' })).status).toBe(422);
        expect((await (await w.as(w.owner)).post(`/visits/${visit}/checkout`, { outcome: 'continue' })).status).toBe(303);
        const r = await (await w.as(w.reception)).json(`/visits/${visit}/next.json`);
        expect(r.body.suggestions).toHaveLength(3);
        expect((await (await w.as(w.otherOwner)).json(`/visits/${visit}/next.json`)).status).toBe(404);
    });
});
