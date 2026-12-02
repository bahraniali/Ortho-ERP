import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { generatedOptions, issuedData, issueGenerated } from '../src/domain/patients/generated.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { insuranceOf, saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { startTreatment } from '../src/domain/services/store.js';
import { seal } from '../src/lib/crypto.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Insurers, a patient's policy and the insurance invoice (decisions/0117, 0212). */
describe('insurance invoice', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return Object.keys((e as ValidationError).errors);
    };

    it('keeps the policy number sealed and only this clinic\'s active insurers', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const insurer = await saveInsurer(owner, { name: 'بیمهٔ نمونه', contract_no: 'Q-1', contract_from: '2026-03-21', contract_until: '2027-03-20' });
        expect(await errorsOf(saveInsurer(owner, { name: 'بیمهٔ نمونه' }))).toEqual(['name']);
        expect(await errorsOf(saveInsurer(owner, { name: 'بیمهٔ وارونه', contract_from: '2027-01-01', contract_until: '2026-01-01' }))).toEqual(['contract_until']);
        await setInsurance(owner, patient, { insurer_id: insurer, policy_no: 'AB-12345', valid_until: '2027-03-20' });
        const row = await db().selectFrom('patient_insurance').select('policy_no').where('patient_id', '=', patient).executeTakeFirstOrThrow();
        expect(row.policy_no).not.toContain('12345');
        expect(await insuranceOf(w.clinicId, patient)).toMatchObject({ insurer: 'بیمهٔ نمونه', policy_no: 'AB-12345', valid_until: '2027-03-20' });

        const other = await saveInsurer(await w.user(w.otherOwner), { name: 'بیمهٔ مطب دیگر' });
        expect(await errorsOf(setInsurance(owner, patient, { insurer_id: other }))).toEqual(['insurer_id']);
        await expect(setInsurance(await w.user(w.otherOwner), patient, { insurer_id: other })).rejects.toBeInstanceOf(HttpError);
        await saveInsurer(owner, { name: 'بیمهٔ نمونه', is_active: false }, insurer);
        expect(await errorsOf(setInsurance(owner, patient, { insurer_id: insurer }))).toEqual(['insurer_id']);

        await setInsurance(owner, patient, { insurer_id: 0 });
        expect(await insuranceOf(w.clinicId, patient)).toBeNull();
    });

    it('offers «صورت‌حساب بیمه» only with a policy and to who records payments, with the ledger\'s figures', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        await db().updateTable('patients').set({ national_code: seal('0012345678') }).where('id', '=', patient).execute();
        await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
        const entry = { clinic_id: w.clinicId, patient_id: patient, treatment_id: treatment, occurred_at: new Date() };
        await db().insertInto('patient_ledger').values([{ ...entry, kind: 'charge', amount: 20_000_000, effect: 20_000_000, ref: 'test:c' }, { ...entry, kind: 'payment', amount: 3_000_000, effect: -3_000_000, ref: 'test:p' }]).execute();

        const codes = async (u: Awaited<ReturnType<World['user']>>) => (await generatedOptions(u, patient)).templates.map((t) => t.code);
        expect(await codes(owner)).not.toContain('insurance_invoice');
        expect(await errorsOf(issueGenerated(owner, patient, { template: 'insurance_invoice', source_id: treatment }))).toEqual(['template']);

        const insurer = await saveInsurer(owner, { name: 'بیمهٔ تکمیلی آزمایشی' });
        await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 70, ceiling_rials: 10_000_000 });
        await setInsurance(owner, patient, { insurer_id: insurer, policy_no: 'P-777' });
        expect(await codes(owner)).toContain('insurance_invoice');
        expect(await codes(await w.user(w.assistant))).not.toContain('insurance_invoice');

        const id = await issueGenerated(owner, patient, { template: 'insurance_invoice', source_id: treatment });
        const rows = Object.fromEntries((await issuedData(w.clinicId, id)).content.rows);
        expect(rows['بیمه']).toBe('بیمهٔ تکمیلی آزمایشی');
        expect(rows['شمارهٔ بیمه']).toBe('P-777');
        expect(rows['کد ملی']).toBe('۰۰۱۲۳۴۵۶۷۸');
        // 70% of 20,000,000 is 14,000,000, capped at the 10,000,000 ceiling; the patient's share is the rest.
        const digits = (v: string) => Number(v.replace(/[^۰-۹]/g, '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))));
        const share = (who: string) => digits(Object.entries(rows).find(([k]) => k.startsWith(who))![1]);
        expect(digits(rows['جمع صورت‌حساب'])).toBe(20_000_000);
        expect(digits(rows['پرداخت‌شده تا امروز'])).toBe(3_000_000);
        expect(share('سهم بیمه')).toBe(10_000_000);
        expect(share('سهم بیمار')).toBe(10_000_000);
    });
});
