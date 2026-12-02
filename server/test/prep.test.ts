import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { saveHistory } from '../src/domain/medical/medical.js';
import { prepList } from '../src/domain/visits/prep.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** The preparation list for a day (decisions/0055). */
describe('preparation list', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    /** An appointment of `type` on `day` at `minute` past midnight, in the given status. */
    const book = async (patient: number, type: string, day: string, minute: number, status: 'confirmed' | 'held' | 'cancelled', clinicId = w.clinicId) => {
        const start = zonedInstant(day, minute);
        await db()
            .insertInto('appointments')
            .values({ clinic_id: clinicId, patient_id: patient, appointment_type_id: await w.typeId(type, clinicId), clinician_id: clinicId === w.clinicId ? w.clinicianStaffId : null, day, starts_at: start, ends_at: new Date(start.getTime() + 1800_000), status })
            .execute();
    };

    it('lists the day\'s expected visits in time order with needs, alerts and summed totals', async () => {
        const day = addDays(localDate(), 1);
        const needs = [{ kind: 'staff', ref: 'assistant', qty: 1 }, { kind: 'device', ref: 'scanner', qty: 1 }, { kind: 'item', ref: 'کیت براکت', qty: 2 }];
        await db().updateTable('appointment_types').set({ needs: JSON.stringify(needs) }).where('id', '=', await w.typeId('bonding')).execute();
        const latex = await w.patient(w.clinicId, 'سارا');
        await saveHistory(await w.user(w.owner), latex, { answers: { latex_allergy: { yes: true } } });
        await book(latex, 'bonding', day, 11 * 60, 'confirmed');
        await book(await w.patient(), 'bonding', day, 9 * 60, 'held');
        await book(await w.patient(), 'adjustment', day, 10 * 60, 'confirmed');
        await book(await w.patient(), 'bonding', day, 12 * 60, 'cancelled');
        await book(await w.patient(w.otherClinicId), 'bonding', day, 9 * 60, 'confirmed', w.otherClinicId);

        const list = await prepList(w.clinicId, day);
        expect(list.visits.map((v) => v.start)).toEqual(['09:00', '10:00', '11:00']);
        expect(list.visits[0].needs).toEqual(['دستیار', 'اسکنر', 'کیت براکت ×۲']);
        expect(list.visits[1].needs).toEqual([]);
        expect(list.visits[2].patient.alerts.map((a) => a.code)).toEqual(['latex_allergy']);
        expect(list.totals).toEqual([
            { kind: 'item', label: 'کیت براکت', qty: 4 },
            { kind: 'device', label: 'اسکنر', qty: 2 },
            { kind: 'staff', label: 'دستیار', qty: 2 },
        ]);
    });

    it('opens on tomorrow for those who see appointments', async () => {
        const page = await (await w.as(w.assistant)).page('/prep');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('Prep');
        expect(page.body.props.day).toBe(addDays(localDate(), 1));
        expect(page.body.props.visits).toHaveLength(3);
        expect((await (await w.as(w.assistant)).page(`/prep?day=${localDate()}`)).body.props.day).toBe(localDate());
    });
});
