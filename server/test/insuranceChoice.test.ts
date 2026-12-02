import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { issuedData, previewGenerated } from '../src/domain/patients/generated.js';
import { confirmSignature, requestSignature } from '../src/domain/patients/signatures.js';
import { saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { applyChoice } from '../src/domain/payments/insuranceChoice.js';
import { saveTariff } from '../src/domain/payments/levelTariffs.js';
import { frozenCover, type TreatmentCover } from '../src/domain/payments/patientCover.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** «درمان با بیمه یا بدون بیمه» and the consent to the difference (decisions/0224). */
describe('applyChoice', () => {
    const cover = (over: number, rule: 'consent' | 'patient_choice'): TreatmentCover => ({ insurer_id: 1, insurer: 'بیمه', terms: null, tariff: { insurer_pays: 40, patient_share: 10, over_tariff: rule, level: 'metal', tariff: 50, over }, split: { insurer: 40, franchise: 10, remainder: over, waived: 0 }, price: 50 + over, priced_on: '2026-11-03' });

    it('drops the cover for «بدون بیمه» and keeps it otherwise', () => {
        expect(applyChoice(cover(30, 'consent'), 'without')).toBeNull();
        expect(applyChoice(cover(30, 'consent'), null)?.split.insurer).toBe(40);
        expect(applyChoice(null, 'with')).toBeNull();
    });

    it('asks the patient’s choice only above the tariff of a «به انتخاب بیمار» row', () => {
        expect(() => applyChoice(cover(30, 'patient_choice'), null)).toThrow();
        expect(applyChoice(cover(30, 'patient_choice'), 'with')).not.toBeNull();
        expect(applyChoice(cover(0, 'patient_choice'), null)).not.toBeNull();
    });
});

describe('insurance difference at «درمان جدید»', () => {
    let w: World;
    let owner: AuthUser;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let service: number;
    let insurer: number;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    const form = { jaw: 'both', bracket: 'metal', months: '18' };
    const plan = { down_percent: 20, split: 'count', count: 4, every_months: 1, first_due_on: localDate() };

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        core.api.accounts.set('acc-1', { id: 'acc-1', name: 'مطب نمونه', external_ref: String(w.clinicId), owner: null, balance_rials: 1_000_000, active: true });
        await db().updateTable('clinics').set({ core_account_id: 'acc-1' }).where('id', '=', w.clinicId).execute();
        service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        await saveServiceDraft(owner, service, { ...def, pricing: { ...def.pricing, base: 0, levels: [{ ...def.pricing.levels[0], key: 'metal', label: 'فلزی', amount: 80_000_000, answers: {} }], default_level: 'metal' } });
        await publishService(owner, service);
        insurer = await saveInsurer(owner, { name: 'بیمهٔ معلم' });
        await saveTariff(owner, service, { insurer_id: insurer, level_key: 'metal', insurer_pays: 40_000_000, patient_share: 10_000_000, over_tariff: 'patient_choice' });
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    const insured = async (name: string) => {
        const patient = await w.patient(w.clinicId, name);
        await db().updateTable('patients').set({ mobile: '09351234567', birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        await setInsurance(owner, patient, { insurer_id: insurer });
        return patient;
    };
    const lastCode = () => [...core.api.messages.values()].at(-1)!.text.match(/(\d{6})/)![1];
    const sign = async (patient: number, treatment: number, template: string) => {
        const desk = await w.user(w.reception);
        const sent = await requestSignature(desk, patient, { template, source_id: treatment, signer: 'patient' });
        return confirmSignature(desk, sent.id, { code: lastCode() });
    };
    const planOf = (patient: number) => db().selectFrom('payment_plans').select(['status', 'total']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
    const claimOf = (treatment: number) => db().selectFrom('insurance_claims').select(['status', 'amount']).where('treatment_id', '=', treatment).executeTakeFirstOrThrow();

    it('shows the cover and asks the choice before it starts', async () => {
        const patient = await insured('سارا');
        const res = await (await w.as(w.owner)).get(`/patients/${patient}/cover-preview?service_id=${service}&level=metal&price=80000000`);
        expect(res.body).toMatchObject({ difference: 30_000_000, choice_required: true, cover: { insurer: 'بیمهٔ معلم', split: { insurer: 40_000_000 } } });
        await expect(startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan })).rejects.toMatchObject({ errors: { insurance: expect.any(String) } });
        expect((await (await w.as(w.assistant)).get(`/patients/${patient}/cover-preview?service_id=${service}&price=1`)).status).toBe(403);
    });

    it('gives the service without insurance: no cover, no claim, the whole price on the plan', async () => {
        const patient = await insured('نگار');
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan, insurance: 'without' });
        expect(await frozenCover(db(), w.clinicId, t)).toBeNull();
        expect(await db().selectFrom('insurance_claims').select('id').where('treatment_id', '=', t).execute()).toEqual([]);
        expect(Number((await planOf(patient)).total)).toBe(80_000_000);
    });

    it('with insurance, owes nothing until the consent; the contract waits for it; the consent is written from the frozen cover', async () => {
        const patient = await insured('ترانه');
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan, insurance: 'with' });
        expect(await planOf(patient)).toMatchObject({ status: 'awaiting_contract' });
        expect(Number((await planOf(patient)).total)).toBe(40_000_000);
        expect((await claimOf(t)).status).toBe('awaiting_contract');

        const page = await previewGenerated(owner, patient, { template: 'insurance_consent', source_id: t });
        expect(page).toContain('مابه‌التفاوت');
        expect(page).toContain(`${(30_000_000).toLocaleString('fa-IR')} ریال`);
        // The contract cannot go out before the consent.
        await expect(sign(patient, t, 'treatment_contract')).rejects.toMatchObject({ errors: { template: expect.any(String) } });

        const consent = await sign(patient, t, 'insurance_consent');
        expect((await issuedData(w.clinicId, consent)).content.title).toContain('رضایت‌نامهٔ مابه‌التفاوت بیمه');
        // Contract-first clinic: the consent alone activates nothing; the contract does.
        expect((await planOf(patient)).status).toBe('awaiting_contract');
        await sign(patient, t, 'treatment_contract');
        expect((await planOf(patient)).status).toBe('active');
        expect((await claimOf(t)).status).toBe('open');
    });

    it('refuses the consent for a treatment without a difference', async () => {
        const patient = await insured('مهسا');
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan, insurance: 'without' });
        await expect(previewGenerated(owner, patient, { template: 'insurance_consent', source_id: t })).rejects.toMatchObject({ errors: { source_id: expect.any(String) } });
    });

    it('where the clinic charges without a contract, the consent is what makes the plan owed', async () => {
        await setPolicy(w.clinicId, 'service', service, 'contract.before_charge', 'off', w.owner.id);
        const patient = await insured('الهام');
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan, insurance: 'with' });
        expect((await planOf(patient)).status).toBe('awaiting_contract');
        await sign(patient, t, 'insurance_consent');
        expect((await planOf(patient)).status).toBe('active');
        expect((await claimOf(t)).status).toBe('open');
    });
});
