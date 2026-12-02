import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { recipientOf } from '../src/domain/messaging/visitText.js';
import { addGuardian, updateGuardian } from '../src/domain/patients/patients.js';
import { HttpError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Companions' roles (decisions/0200): one primary per patient, messages only to those who take them. */
describe('guardian roles', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const rows = (patientId: number) => db().selectFrom('guardians').select(['id', 'name', 'is_primary', 'receives_messages', 'is_legal']).where('patient_id', '=', patientId).orderBy('id').execute();

    it('keeps one primary and sends messages to the primary of those who take them', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'آرین');
        await db().updateTable('patients').set({ mobile: null }).where('id', '=', patient).execute();
        await addGuardian(owner, patient, { name: 'پدر آرین', mobile: '09351230001', relation: 'پدر', receives_messages: false, is_primary: true });
        expect(await recipientOf(patient)).toBeNull();
        await addGuardian(owner, patient, { name: 'مادر آرین', mobile: '09351230002', relation: 'مادر', receives_messages: true, is_legal: true });
        await addGuardian(owner, patient, { name: 'خالهٔ آرین', mobile: '09351230003', receives_messages: true });
        expect(await recipientOf(patient)).toBe('09351230002');

        const [father, , aunt] = await rows(patient);
        await updateGuardian(owner, patient, aunt.id, { name: 'خالهٔ آرین', mobile: '09351230003', receives_messages: true, is_primary: true });
        const after = await rows(patient);
        expect(after.filter((g) => g.is_primary).map((g) => g.id)).toEqual([aunt.id]);
        expect(after.find((g) => g.id === father.id)?.is_primary).toBe(0);
        expect(await recipientOf(patient)).toBe('09351230003');
    });

    it('refuses another clinic\'s companion', async () => {
        const owner = await w.user(w.owner);
        const other = await w.patient(w.otherClinicId, 'غریبه');
        await db().insertInto('guardians').values({ clinic_id: w.otherClinicId, patient_id: other, name: 'ولی غریبه', mobile: '09351239999' }).execute();
        const g = (await rows(other))[0];
        await expect(updateGuardian(owner, other, g.id, { name: 'هک', mobile: '09351230009' })).rejects.toBeInstanceOf(HttpError);
    });
});
