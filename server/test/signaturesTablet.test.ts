import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readStored } from '../src/domain/files/files.js';
import { issuedData } from '../src/domain/patients/generated.js';
import { requestSignature, signOnTablet } from '../src/domain/patients/signatures.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Contracts and consents signed by drawing on the clinic's tablet (decisions/0332), beside the SMS code. */
describe('signing on the clinic\'s tablet', () => {
    let w: World;
    const DRAWING = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A patient with no mobile, in treatment. */
    const treated = async () => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ mobile: null, birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        return { patient, treatment };
    };

    it('issues a contract with the drawing on the page, for a patient no code can reach', async () => {
        const { patient, treatment } = await treated();
        const desk = await w.user(w.reception);
        expect(Object.keys(await errorsOf(requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' })))).toEqual(['signer']);
        expect(Object.keys(await errorsOf(signOnTablet(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient', drawing: '' })))).toEqual(['drawing']);
        expect(Object.keys(await errorsOf(signOnTablet(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient', drawing: 'data:image/svg+xml;base64,PHN2Zy8+' })))).toEqual(['drawing']);
        expect(Object.keys(await errorsOf(signOnTablet(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient', drawing: `${DRAWING}"><script>` })))).toEqual(['drawing']);

        const doc = await signOnTablet(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient', drawing: DRAWING });
        const row = await db().selectFrom('documents').selectAll().where('id', '=', doc).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ kind: 'contract', source: 'system', treatment_id: treatment });
        const page = (await readStored(row.file_path!)).toString();
        expect(page).toContain('امضا روی تبلت مطب');
        expect(page).toContain(`<img class="drawn" src="${DRAWING}"`);
        expect((await issuedData(w.clinicId, doc)).signature).toMatchObject({ method: 'tablet', mobile: '', image: DRAWING });
        expect(await db().selectFrom('signature_requests').select(['method', 'status', 'document_id']).where('patient_id', '=', patient).execute()).toEqual([{ method: 'tablet', status: 'signed', document_id: doc }]);
        expect(await db().selectFrom('audit_logs').select('id').where('action', '=', 'document.signed').where('subject_id', '=', patient).execute()).toHaveLength(1);
    });

    it('lets a guardian on file sign for a minor, and never someone else', async () => {
        const { patient, treatment } = await treated();
        await db().updateTable('patients').set({ birth_date: '2015-01-01' }).where('id', '=', patient).execute();
        const g = Number((await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: patient, name: 'مادر بیمار', mobile: '', relation: 'مادر' }).executeTakeFirstOrThrow()).insertId);
        const desk = await w.user(w.reception);
        expect((await errorsOf(signOnTablet(desk, patient, { template: 'treatment_consent', source_id: treatment, signer: 'patient', drawing: DRAWING }))).signer).toContain('ولی');
        const doc = await signOnTablet(desk, patient, { template: 'treatment_consent', source_id: treatment, signer: `guardian:${g}`, drawing: DRAWING });
        expect((await issuedData(w.clinicId, doc)).signature).toMatchObject({ name: 'مادر بیمار', relation: 'مادر', method: 'tablet' });
    });

    it('keeps to the way the clinic chose', async () => {
        const { patient, treatment } = await treated();
        const desk = await w.user(w.reception);
        await setPolicy(w.clinicId, 'clinic', w.clinicId, 'signature.method', 'sms', w.owner.id);
        expect(Object.keys(await errorsOf(signOnTablet(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient', drawing: DRAWING })))).toEqual(['signer']);
        await setPolicy(w.clinicId, 'clinic', w.clinicId, 'signature.method', 'tablet', w.owner.id);
        await db().updateTable('patients').set({ mobile: '09351234567' }).where('id', '=', patient).execute();
        expect((await errorsOf(requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' }))).signer).toContain('تبلت');
        await setPolicy(w.clinicId, 'clinic', w.clinicId, 'signature.method', 'both', w.owner.id);
    });
});
