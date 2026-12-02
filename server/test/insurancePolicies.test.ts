import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { journal } from '../src/domain/payments/accountingExport.js';
import { closeClaim, receiveClaim } from '../src/domain/payments/claims.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { insuranceOf, patientPolicies, saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { insurerReport } from '../src/domain/payments/insurerReport.js';
import { frozenCover, patientCover } from '../src/domain/payments/patientCover.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Several policies per patient, «حساب بیمه‌ها» and the insurers in the accounting export (decisions/0225). */
describe('insurance policies and accounts', () => {
    let w: World;
    let owner: AuthUser;
    let service: number;
    let basic: number;
    let extra: number;
    const form = { jaw: 'both', bracket: 'metal', months: '18' };
    const plan = { down_percent: 20, split: 'count', count: 4, every_months: 1, first_due_on: localDate() };
    const today = localDate();

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
        service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        await saveServiceDraft(owner, service, { ...def, pricing: { ...def.pricing, base: 100_000_000, levels: [] } });
        await publishService(owner, service);
        await setPolicy(w.clinicId, 'service', service, 'contract.before_charge', 'off', w.owner.id);
        basic = await saveInsurer(owner, { name: 'بیمهٔ پایه', accounting_code: '1311' });
        extra = await saveInsurer(owner, { name: 'بیمهٔ تکمیلی' });
        // The basic insurer pays 20,000,000 of 100,000,000; the supplementary 40,000,000.
        await saveCoverage(owner, basic, { target: 'all', covered: true, ceiling_percent: 20, franchise_percent: 0 });
        await saveCoverage(owner, extra, { target: 'all', covered: true, ceiling_percent: 40, franchise_percent: 0 });
    });

    it('keeps one policy per insurer, edits and removes one without touching the other', async () => {
        const patient = await w.patient(w.clinicId, 'رضا');
        await setInsurance(owner, patient, { insurer_id: basic, policy_no: 'B-1' });
        await setInsurance(owner, patient, { insurer_id: extra, policy_no: 'E-1' });
        await setInsurance(owner, patient, { insurer_id: basic, policy_no: 'B-2' });
        expect((await patientPolicies(w.clinicId, patient)).map((p) => [p.insurer, p.policy_no])).toEqual([['بیمهٔ پایه', 'B-2'], ['بیمهٔ تکمیلی', 'E-1']]);
        expect((await insuranceOf(w.clinicId, patient, extra))?.policy_no).toBe('E-1');
        await setInsurance(owner, patient, { insurer_id: basic, remove: true });
        expect((await patientPolicies(w.clinicId, patient)).map((p) => p.insurer_id)).toEqual([extra]);
        const page = (await (await w.as(w.owner)).page(`/patients/${patient}`)).body.props;
        expect(page.insurance.policies).toEqual([expect.objectContaining({ insurer_id: extra, policy_no: 'E-1' })]);
    });

    it('covers a treatment by the policy «درمان جدید» names, else the one that pays the most', async () => {
        const patient = await w.patient(w.clinicId, 'نازنین');
        await setInsurance(owner, patient, { insurer_id: basic });
        await setInsurance(owner, patient, { insurer_id: extra });
        expect((await patientCover(db(), w.clinicId, patient, service, 100_000_000, null))?.insurer_id).toBe(extra);
        expect((await patientCover(db(), w.clinicId, patient, service, 100_000_000, null, basic))?.split.insurer).toBe(20_000_000);
        const preview = (await (await w.as(w.owner)).get(`/patients/${patient}/cover-preview?service_id=${service}&price=100000000&insurer_id=${basic}`)).body;
        expect(preview.options.map((o: { insurer_id: number }) => o.insurer_id)).toEqual([basic, extra]);
        expect(preview.cover.insurer_id).toBe(basic);

        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan, insurer_id: basic });
        expect((await frozenCover(db(), w.clinicId, t))?.insurer_id).toBe(basic);
        const other = await w.patient(w.clinicId, 'بی‌بیمه');
        await expect(startTreatment(owner, other, { service_id: service, clinician_id: w.clinicianStaffId, form, plan, insurer_id: basic })).rejects.toMatchObject({ errors: { insurer_id: expect.any(String) } });
    });

    it('reports each insurer’s open claims by age, its monthly payments and its shortfall rate', async () => {
        const patient = await w.patient(w.clinicId, 'کاوه');
        await setInsurance(owner, patient, { insurer_id: extra });
        const fresh = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan });
        const old = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan });
        const claim = async (t: number) => (await db().selectFrom('insurance_claims').select('id').where('treatment_id', '=', t).executeTakeFirstOrThrow()).id;
        await db().updateTable('insurance_claims').set({ activated_at: new Date(`${addDays(today, -75)}T08:00:00Z`) }).where('id', '=', await claim(old)).execute();
        await receiveClaim(owner, await claim(fresh), { amount: 30_000_000, received_on: today });
        await closeClaim(owner, await claim(fresh));

        const report = await insurerReport(w.clinicId);
        expect(report.months).toHaveLength(6);
        const a = report.insurers.find((i) => i.insurer_id === extra)!;
        expect(a.aging.upTo90).toBe(40_000_000);
        expect(a.received.at(-1)).toBe(30_000_000);
        expect(a).toMatchObject({ closed_amount: 40_000_000, shortfall: 10_000_000, shortfall_rate: 25 });
        expect((await (await w.as(w.finance)).page('/insurance-claims')).body.props.report.insurers.length).toBeGreaterThan(0);
    });

    it('exports each insurer as its own receivable: the claim, the insurer’s payment and the shortfall moved to the patient', async () => {
        const lines = await journal(w.clinicId, today, today);
        expect(lines.reduce((n, l) => n + l.debit, 0)).toBe(lines.reduce((n, l) => n + l.credit, 0));
        const own = (needle: string) => lines.filter((l) => l.description.includes(needle));
        // The basic insurer's claim on its own code; the supplementary one named until finance sets a code.
        expect(own('طلب از بیمهٔ پایه').find((l) => l.debit)?.account).toBe('1311');
        expect(own('طلب از بیمهٔ تکمیلی').find((l) => l.debit)?.account).toBe('«طلب از بیمه، بیمهٔ تکمیلی»');
        expect(own('واریز بیمهٔ تکمیلی').find((l) => l.credit)).toMatchObject({ account: '«طلب از بیمه، بیمهٔ تکمیلی»', credit: 30_000_000 });
        const shortfall = own('کسور بیمهٔ تکمیلی');
        expect(shortfall.find((l) => l.credit)).toMatchObject({ account: '«طلب از بیمه، بیمهٔ تکمیلی»', credit: 10_000_000 });
        expect(shortfall.find((l) => l.debit)?.account).toContain('بیماران');
    });
});
