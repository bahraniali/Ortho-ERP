import { beforeAll, describe, expect, it } from 'vitest';
import { activeTreatments, activeTreatmentsOf } from '../src/domain/clinical/sessions.js';
import { db } from '../src/db/index.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** The day boards' treatment choices read in one query (debt review 2026-11-15): the same answer as one patient at a time. */
describe('activeTreatmentsOf', () => {
    let w: World;
    let treated: number;
    let untreated: number;

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        treated = await w.patient();
        untreated = await w.patient();
        await startTreatment(owner, treated, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
    });

    it('gives each patient the same choices as activeTreatments, and an empty list to a patient with none', async () => {
        const many = await activeTreatmentsOf(w.clinicId, [treated, untreated, treated]);
        expect(many.get(treated)).toEqual(await activeTreatments(db(), w.clinicId, treated));
        expect(many.get(treated)!.length).toBe(1);
        expect(many.get(untreated)).toEqual([]);
    });

    it('reads nothing for no patients and nothing of another clinic', async () => {
        expect((await activeTreatmentsOf(w.clinicId, [])).size).toBe(0);
        expect((await activeTreatmentsOf(w.otherClinicId, [treated])).get(treated)).toEqual([]);
    });
});
