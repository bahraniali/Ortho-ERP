import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { previewGenerated } from '../src/domain/patients/generated.js';
import { confirmSignature, isMinor, requestSignature, signersOf } from '../src/domain/patients/signatures.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** The treatment plan signed apart from the contract; a minor signs through a guardian (decisions/0173). */
describe('signed treatment plan', () => {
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

    const lastCode = () => [...core.api.messages.values()].at(-1)!.text.match(/(\d{6})/)![1];
    const treated = async (birth: string | null) => {
        const patient = await w.patient();
        await db().updateTable('patients').set({ mobile: '09351234567', birth_date: birth }).where('id', '=', patient).execute();
        await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: patient, name: 'مریم رضایی', relation: 'مادر', mobile: '09121112233' }).execute();
        const treatment = await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'ceramic', months: '20' } });
        return { patient, treatment };
    };

    it('tells minors from adults by the birth date, and never stops the desk on a missing one', () => {
        expect(isMinor(null, '2026-11-01')).toBe(false);
        expect(isMinor('2008-11-01', '2026-11-01')).toBe(false);
        expect(isMinor('2008-11-02', '2026-11-01')).toBe(true);
    });

    it('prints what will be done in words, without the price, and is signed into «مدارک» as the treatment plan', async () => {
        const { patient, treatment } = await treated('1990-01-01');
        const desk = await w.user(w.reception);
        const page = await previewGenerated(desk, patient, { template: 'treatment_plan', source_id: treatment });
        expect(page).toContain('طرح درمان');
        expect(page).toContain('سرامیکی');
        expect(page).toContain('هر دو فک');
        expect(page).not.toContain('هزینهٔ درمان');
        const sent = await requestSignature(desk, patient, { template: 'treatment_plan', source_id: treatment, signer: 'patient' });
        const doc = await confirmSignature(desk, sent.id, { code: lastCode() });
        expect(await db().selectFrom('documents').select(['kind', 'template']).where('id', '=', doc).executeTakeFirstOrThrow()).toEqual({ kind: 'treatment_plan', template: 'treatment_plan@3' });
    });

    it('sends a minor\'s code only to a guardian, unless the clinic allows the patient', async () => {
        const { patient, treatment } = await treated(addDays(localDate(), -365 * 12));
        const desk = await w.user(w.reception);
        const signers = await signersOf(w.clinicId, patient);
        expect(signers.minor).toBe(true);
        expect(signers.map((s) => s.key)).toEqual([expect.stringMatching(/^guardian:/)]);
        await expect(requestSignature(desk, patient, { template: 'treatment_plan', source_id: treatment, signer: 'patient' })).rejects.toMatchObject({ errors: { signer: expect.stringContaining('زیر ۱۸') } });
        const sent = await requestSignature(desk, patient, { template: 'treatment_plan', source_id: treatment, signer: signers[0].key });
        expect([...core.api.messages.values()].at(-1)!.to).toBe('09121112233');
        expect(sent.sent_to).toBe('0912•••2233');

        await setPolicy(w.clinicId, 'clinic', w.clinicId, 'signature.minor_signer', 'any', w.owner.id);
        expect((await signersOf(w.clinicId, patient)).map((s) => s.key)).toContain('patient');
    });
});
