import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { documentSlots } from '../src/domain/patients/documentSlots.js';
import { acceptDocument, uploadDocument } from '../src/domain/patients/documents.js';
import { patientDetail } from '../src/domain/patients/patients.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** Each active treatment's document checklist, counted as the prerequisites count (decisions/0065). */
describe('document slots', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    let n = 0;
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, ++n)]);

    it('lists what the service and the open stages ask for, and what the patient already has', async () => {
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const kinds = async () => (await documentSlots(w.clinicId, patient))[treatment];

        expect((await kinds()).map((s) => [s.kind, s.required, s.have])).toEqual(expect.arrayContaining([['opg', true, 0], ['photos', true, 0], ['contract', true, 0]]));
        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, patient, { kind: 'opg', treatment_id: treatment }, png());
        // A patient's own upload counts only once staff accept it, as for the prerequisites.
        const sent = await uploadDocument({ clinicId: w.clinicId, userId: null, source: 'patient' }, patient, { kind: 'photos' }, png(), { kinds: ['photos'] });
        expect((await kinds()).find((s) => s.kind === 'photos')!.have).toBe(0);
        await acceptDocument(await w.user(w.owner), sent);
        const slots = await kinds();
        expect(slots.find((s) => s.kind === 'opg')).toMatchObject({ label: 'OPG', have: 1 });
        expect(slots.find((s) => s.kind === 'photos')!.have).toBe(1);

        const detail = await patientDetail(await w.user(w.owner), patient);
        expect(detail.treatments.find((t) => t.id === treatment)!.document_slots).toEqual(slots);
        // Another clinic sees nothing of this patient.
        expect(await documentSlots(w.otherClinicId, patient)).toEqual({});
    });
});
