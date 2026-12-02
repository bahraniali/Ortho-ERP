import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { patientFacts } from '../src/domain/bpms/facts.js';
import { missingConsulteeDocs } from '../src/domain/patients/consulteeDocs.js';
import { setKindValidity, clinicKinds } from '../src/domain/patients/documentKinds.js';
import { documentSlots } from '../src/domain/patients/documentSlots.js';
import { servesTreatment } from '../src/domain/patients/documentValidity.js';
import { uploadDocument } from '../src/domain/patients/documents.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addMonths, localDate } from '../src/lib/time.js';
import { World } from './world.js';

let w: World;
beforeAll(async () => {
    w = await World.build();
});

let n = 0;
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, ++n)]);
const today = localDate();

describe('document validity (decisions/0197)', () => {
    it('judges a document against the day a treatment starts', () => {
        const doc = (taken: string, treatment: number | null = null) => ({ kind: 'opg', treatment_id: treatment, taken_on: taken, created_at: new Date() });
        expect(servesTreatment(doc(addMonths(today, -5)), 6, { treatmentId: null, day: today })).toBe(true);
        expect(servesTreatment(doc(addMonths(today, -7)), 6, { treatmentId: null, day: today })).toBe(false);
        // The treatment that started with it keeps it.
        expect(servesTreatment(doc(addMonths(today, -20)), 6, { treatmentId: 1, day: addMonths(today, -18) })).toBe(true);
        expect(servesTreatment(doc('2020-01-01'), 'always', { treatmentId: null, day: today })).toBe(true);
        expect(servesTreatment(doc(today, 2), 'treatment', { treatmentId: 1, day: today })).toBe(false);
        expect(servesTreatment(doc(today, 1), 'treatment', { treatmentId: 1, day: today })).toBe(true);
    });

    it('asks a new treatment for an OPG older than six months, without calling the old one a gap elsewhere', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, patient, { kind: 'opg', taken_on: addMonths(today, -8) }, png());
        expect((await patientFacts(db(), w.clinicId, patient)).documents.has('opg')).toBe(false);

        await setPolicy(w.clinicId, 'clinic', 0, 'consultee.documents', { mode: 'warn', kinds: ['opg'] }, w.owner.id);
        expect((await missingConsulteeDocs(w.clinicId, [patient])).missing.get(patient)).toEqual(['OPG']);
        await setPolicy(w.clinicId, 'clinic', 0, 'consultee.documents', { mode: 'off', kinds: ['opg'] }, w.owner.id);

        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const opg = async () => (await documentSlots(w.clinicId, patient))[treatment].find((s) => s.kind === 'opg')!;
        expect(await opg()).toMatchObject({ have: 0, stale: 1, newest: { day: addMonths(today, -8), approximate: false } });

        // The clinic can keep OPGs for a year; then the same file serves.
        await setKindValidity(owner, 'opg', 12);
        expect((await clinicKinds(w.clinicId)).find((k) => k.code === 'opg')!.validity).toBe(12);
        expect(await opg()).toMatchObject({ have: 1, stale: 0 });

        // A treatment that started long ago keeps the OPG it started with.
        await setKindValidity(owner, 'opg', 6);
        await db().updateTable('patient_treatments').set({ started_at: new Date(`${addMonths(today, -7)}T08:00:00Z`) }).where('id', '=', treatment).execute();
        expect((await opg()).have).toBe(1);
    });
});

describe('a doctor asks for a new document (decisions/0198)', () => {
    it('stops counting older files of that kind until a newer one is filed', async () => {
        const { requestNewDocument } = await import('../src/domain/patients/documentRequests.js');
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, patient, { kind: 'cbct', taken_on: addMonths(today, -1) }, png());
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        expect((await patientFacts(db(), w.clinicId, patient)).documents.has('cbct')).toBe(true);

        await requestNewDocument(owner, patient, { kind: 'cbct', note: 'ضایعهٔ ناحیهٔ ۴۶' });
        expect((await patientFacts(db(), w.clinicId, patient)).documents.has('cbct')).toBe(false);
        const slot = async () => (await documentSlots(w.clinicId, patient))[treatment].find((s) => s.kind === 'cbct')!;
        expect(await slot()).toMatchObject({ required: true, have: 0, stale: 1, requested_on: today });

        await uploadDocument({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' }, patient, { kind: 'cbct', taken_on: today }, png());
        expect((await slot()).have).toBe(1);
        await expect(requestNewDocument(await w.user(w.otherOwner, w.otherClinicId), patient, { kind: 'cbct' })).rejects.toMatchObject({ status: 404 });
    });
});
