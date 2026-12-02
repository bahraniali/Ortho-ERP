import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveModules } from '../src/domain/app/modules.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { fakeCases } from '../src/domain/lab/fake/cases.js';
import { runLabReadiness, unreadyVisits } from '../src/domain/lab/readiness.js';
import { bookAsPatient } from '../src/domain/scheduling/booking.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** Visits that wait for the lab (decisions/0111). */
describe('lab readiness', () => {
    let w: World;
    let patient: number;
    let orderId: number;
    let typeId: number;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        await saveModules(w.clinicId, { app: true, lab: true });
        patient = await w.patient(w.clinicId, 'ترانه');
        typeId = await w.typeId('aligner_delivery');
        const now = new Date().toISOString();
        fakeCases().rows.push({ id: 77, code: 'AL-77', clinic_id: w.clinicId, clinic_patient_id: patient, doctor_mobile: '', patient: { name: 'ترانه', mobile: '09351234567' }, service: 'aligner', notes: null, status: 'production', step: 'production', missing: [], documents: [], updated_at: now });
        const r = await db().insertInto('lab_orders').values({ clinic_id: w.clinicId, patient_id: patient, lab_case_id: 77, lab_code: 'AL-77', service: 'aligner', status: 'production', step: 'production', created_at: new Date(), updated_at: new Date() }).executeTakeFirstOrThrow();
        orderId = Number(r.insertId);
    });

    it('marks the starter aligner delivery as waiting for the lab', async () => {
        const t = await db().selectFrom('appointment_types').select('needs_lab').where('id', '=', typeId).executeTakeFirstOrThrow();
        expect(t.needs_lab).toBe(1);
    });

    it('refuses online booking while the order is on its way', async () => {
        const day = addDays(localDate(), 7);
        const err = await bookAsPatient({ kind: 'patient', clinicId: w.clinicId, mobile: '09351234567' }, { patient_id: patient, appointment_type_id: typeId, day, start: '10:00' }).catch((e) => e);
        expect(err?.errors?.start ?? '').toContain('لابراتوار');
    });

    it('warns of a visit in three days, and tells reception and the patient when the order ships', async () => {
        const day = addDays(localDate(), 2);
        const at = zonedInstant(day, 10 * 60);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: typeId, day, starts_at: at, ends_at: new Date(at.getTime() + 1800_000), status: 'confirmed', source: 'staff' }).execute();
        expect((await unreadyVisits(w.clinicId)).map((v) => v.patient_id)).toEqual([patient]);
        // The notification speaks only where the clinic switched the «دیر شدن کار لابراتوار» task off (decisions/0300).
        await db().insertInto('task_data_checks').values({ clinic_id: w.clinicId, check_key: 'lab_wait', enabled: 0, role: 'reception', days: null }).execute();
        await runLabReadiness(new Date(), { force: true });
        await runLabReadiness(new Date(), { force: true });
        const waits = await db().selectFrom('notifications').select('id').where('event', '=', 'lab.not_ready').where('clinic_id', '=', w.clinicId).execute();
        expect(waits.length).toBeGreaterThan(0);
        const before = waits.length;

        fakeCases().rows.find((c) => c.id === 77)!.status = 'shipped';
        await runLabReadiness(new Date(), { force: true });
        await runLabReadiness(new Date(), { force: true });
        expect((await db().selectFrom('lab_orders').select('status').where('id', '=', orderId).executeTakeFirstOrThrow()).status).toBe('shipped');
        const shipped = await db().selectFrom('notifications').select('recipient').where('event', '=', 'lab.shipped').where('clinic_id', '=', w.clinicId).execute();
        expect(shipped.length).toBeGreaterThan(0);
        expect(new Set(shipped.map((s) => s.recipient)).size).toBe(shipped.length);
        expect(await unreadyVisits(w.clinicId)).toEqual([]);
        expect((await db().selectFrom('notifications').select('id').where('event', '=', 'lab.not_ready').where('clinic_id', '=', w.clinicId).execute()).length).toBe(before);
    });
});
