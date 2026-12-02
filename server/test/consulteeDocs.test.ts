import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { changeStatus } from '../src/domain/scheduling/booking.js';
import { daySchedule } from '../src/domain/scheduling/calendar.js';
import { startTreatment } from '../src/domain/services/store.js';
import { localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «مدارک لازم مشاورهٔ اول»: a consultee brings the OPG before check-in (decisions/0136). */
describe('first-visit documents', () => {
    let w: World;
    const today = localDate();
    let minute = 8 * 60;
    const book = async (patientId: number) => {
        minute += 30;
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patientId, appointment_type_id: await w.typeId('adjustment'), day: today, starts_at: zonedInstant(today, minute), ends_at: zonedInstant(today, minute + 20), status: 'confirmed', source: 'staff' })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };
    const status = async (id: number) => (await db().selectFrom('appointments').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;

    beforeAll(async () => {
        w = await World.build();
        await setPolicy(w.clinicId, 'clinic', 0, 'consultee.documents', { mode: 'block', kinds: ['opg'] }, w.owner.id);
    });

    it('holds a consultee without an OPG until someone allowed gives a reason', async () => {
        const desk = await w.user(w.reception);
        const patient = await w.patient(w.clinicId, 'بی OPG');
        const appt = await book(patient);
        const day = await daySchedule(w.clinicId, today);
        expect(day.appointments.find((a) => a.id === appt)).toMatchObject({ missing_docs: ['OPG'], docs_block: true });

        await expect(changeStatus(desk, appt, 'checked_in')).rejects.toMatchObject({ errors: { reason: expect.stringContaining('OPG') } });
        expect(await status(appt)).toBe('confirmed');
        const finance = await w.user(w.finance);
        await expect(changeStatus(finance, appt, 'checked_in', 'عکس همراهش است')).rejects.toMatchObject({ errors: { reason: expect.any(String) } });
        await changeStatus(desk, appt, 'checked_in', 'عکس همراهش است');
        expect(await status(appt)).toBe('checked_in');
    });

    it('lets in a consultee with an OPG, and a patient, without asking', async () => {
        const desk = await w.user(w.reception);
        const withOpg = await w.patient(w.clinicId, 'با OPG');
        await db().insertInto('documents').values({ clinic_id: w.clinicId, patient_id: withOpg, kind: 'opg', title: 'OPG' }).execute();
        const patient = await w.patient(w.clinicId, 'بیمار');
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const a = await book(withOpg);
        const b = await book(patient);
        const day = await daySchedule(w.clinicId, today);
        expect(day.appointments.filter((x) => [a, b].includes(x.id)).map((x) => x.missing_docs)).toEqual([[], []]);
        await changeStatus(desk, a, 'checked_in');
        await changeStatus(desk, b, 'checked_in');
        expect([await status(a), await status(b)]).toEqual(['checked_in', 'checked_in']);
    });

    it('only warns when the clinic says so', async () => {
        await setPolicy(w.clinicId, 'clinic', 0, 'consultee.documents', { mode: 'warn', kinds: ['opg', 'photos'] }, w.owner.id);
        const appt = await book(await w.patient(w.clinicId, 'هشدار'));
        const row = (await daySchedule(w.clinicId, today)).appointments.find((a) => a.id === appt)!;
        expect(row.docs_block).toBe(false);
        expect(row.missing_docs).toHaveLength(2);
        await changeStatus(await w.user(w.reception), appt, 'checked_in');
        expect(await status(appt)).toBe('checked_in');
    });
});
