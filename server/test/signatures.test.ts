import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { readStored } from '../src/domain/files/files.js';
import { issueGenerated, issuedData } from '../src/domain/patients/generated.js';
import { listDocuments } from '../src/domain/patients/documents.js';
import { confirmSignature, requestSignature } from '../src/domain/patients/signatures.js';
import { startTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** Contracts, consents and addenda signed with the patient's SMS code (decisions/0076). */
describe('signing with an SMS code', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        core.api.accounts.set('acc-1', { id: 'acc-1', name: 'مطب نمونه', external_ref: String(w.clinicId), owner: null, balance_rials: 1_000_000, active: true });
        await db().updateTable('clinics').set({ core_account_id: 'acc-1' }).where('id', '=', w.clinicId).execute();
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const treated = async () => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ mobile: '09351234567', birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        return { patient, treatment };
    };
    /** The code in the last SMS Core was asked to send. */
    const lastCode = () => [...core.api.messages.values()].at(-1)!.text.match(/(\d{6})/)![1];

    it('issues a contract only with the code the patient received, with the signature on the page', async () => {
        const { patient, treatment } = await treated();
        const desk = await w.user(w.reception);
        expect(Object.keys(await errorsOf(issueGenerated(desk, patient, { template: 'treatment_contract', source_id: treatment })))).toEqual(['template']);
        const sent = await requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' });
        expect(sent.sent_to).toBe('0935•••4567');
        const sms = [...core.api.messages.values()].at(-1)!;
        expect(sms.to).toBe('09351234567');
        const stored = await db().selectFrom('signature_requests').selectAll().where('id', '=', sent.id).executeTakeFirstOrThrow();
        expect(stored.code_hash).not.toContain(lastCode());

        expect((await errorsOf(confirmSignature(desk, sent.id, { code: '000000' }))).code).toBe('کد درست نیست.');
        const doc = await confirmSignature(desk, sent.id, { code: lastCode() });
        const row = await db().selectFrom('documents').selectAll().where('id', '=', doc).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ kind: 'contract', source: 'system', template: 'treatment_contract@7', treatment_id: treatment });
        const page = (await readStored(row.file_path!)).toString();
        expect(page).toContain('امضا با کد پیامکی');
        expect(page).toContain('0935•••4567');
        expect((await issuedData(w.clinicId, doc)).signature).toMatchObject({ request: sent.id, mobile: '0935•••4567' });
        // Used once; the patient sees it in the app.
        expect((await errorsOf(confirmSignature(desk, sent.id, { code: lastCode() }))).code).toContain('قبلاً امضا');
        expect((await listDocuments(w.clinicId, patient, { forPatient: true })).map((d) => d.id)).toContain(doc);
    });

    it('signs what was shown even if the clinic\'s wording changes before the code comes back', async () => {
        const { patient, treatment } = await treated();
        const owner = await w.as(w.owner);
        const sent = await requestSignature(await w.user(w.reception), patient, { template: 'treatment_consent', source_id: treatment, signer: 'patient' });
        const code = lastCode();
        expect((await owner.put('/settings/document-texts', { code: 'consent', body: 'متن تازهٔ رضایت‌نامه که پس از ارسال کد نوشته شد.' })).status).toBe(303);
        const doc = await confirmSignature(await w.user(w.reception), sent.id, { code });
        const page = (await readStored((await db().selectFrom('documents').select('file_path').where('id', '=', doc).executeTakeFirstOrThrow()).file_path!)).toString();
        expect(page).toContain('روش درمان، مدت تقریبی');
        expect(page).not.toContain('متن تازه');
        expect((await owner.page('/settings/document-texts')).body.props.texts.find((t: { code: string }) => t.code === 'consent')).toMatchObject({ version: 1 });
    });

    it('stops after five wrong codes, voids older codes, and sends only to numbers on file', async () => {
        const { patient, treatment } = await treated();
        const desk = await w.user(w.reception);
        expect(Object.keys(await errorsOf(requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'guardian:999' })))).toEqual(['signer']);
        const first = await requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' });
        const firstCode = lastCode();
        const second = await requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' });
        expect((await errorsOf(confirmSignature(desk, first.id, { code: firstCode }))).code).toContain('دیگر معتبر نیست');
        for (let i = 0; i < 4; i++) await errorsOf(confirmSignature(desk, second.id, { code: '111111' }));
        expect((await errorsOf(confirmSignature(desk, second.id, { code: '111111' }))).code).toContain('چند بار');
        expect((await errorsOf(confirmSignature(desk, second.id, { code: lastCode() }))).code).toContain('دیگر معتبر نیست');
        expect((await (await w.as(w.otherOwner)).post(`/signatures/${second.id}/confirm`, { code: '123456' })).status).toBe(404);
    });

    it('adds a signed addendum to a signed contract without touching it', async () => {
        const { patient, treatment } = await treated();
        const desk = await w.user(w.reception);
        const s1 = await requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' });
        const contract = await confirmSignature(desk, s1.id, { code: lastCode() });
        expect(Object.keys(await errorsOf(requestSignature(desk, patient, { template: 'contract_addendum', source_id: contract, signer: 'patient', text: 'کوتاه' })))).toEqual(['text']);
        const s2 = await requestSignature(desk, patient, { template: 'contract_addendum', source_id: contract, signer: 'patient', text: 'هزینهٔ درمان با افزودن فک پایین ده میلیون ریال بیشتر شد.' });
        const addendum = await confirmSignature(desk, s2.id, { code: lastCode() });
        const rows = await db().selectFrom('documents').select(['id', 'template', 'treatment_id', 'supersedes_id']).where('id', 'in', [contract, addendum]).orderBy('id').execute();
        expect(rows).toEqual([
            { id: contract, template: 'treatment_contract@7', treatment_id: treatment, supersedes_id: null },
            { id: addendum, template: 'contract_addendum@1', treatment_id: treatment, supersedes_id: null },
        ]);
        expect((await issuedData(w.clinicId, addendum)).content.terms).toEqual(['هزینهٔ درمان با افزودن فک پایین ده میلیون ریال بیشتر شد.']);
    });

    it('refuses to send without the clinic\'s SMS', async () => {
        const { patient, treatment } = await treated();
        await db().updateTable('clinics').set({ core_account_id: null }).where('id', '=', w.clinicId).execute();
        expect(Object.keys(await errorsOf(requestSignature(await w.user(w.reception), patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' })))).toEqual(['signer']);
        await db().updateTable('clinics').set({ core_account_id: 'acc-1' }).where('id', '=', w.clinicId).execute();
    });
});
