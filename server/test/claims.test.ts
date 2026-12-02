import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { claimList, closeClaim, receiveClaim, submitClaim } from '../src/domain/payments/claims.js';
import { onContractSigned } from '../src/domain/payments/contractCharge.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { earningsBoard } from '../src/domain/payments/earnings.js';
import { saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { ledgerByTreatment } from '../src/domain/payments/treatmentProfit.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «طلب از بیمه»: the insurer's part, its payments and the shortfall to the patient (decisions/0214). */
describe('insurance claims', () => {
    let w: World;
    let owner: AuthUser;
    let service: number;
    let insurer: number;
    const form = { jaw: 'both', bracket: 'metal', months: '18' };
    const plan = { down_percent: 20, split: 'count', count: 4, every_months: 1, first_due_on: localDate() };

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
        service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        await saveServiceDraft(owner, service, { ...def, pricing: { ...def.pricing, base: 100_000_000, levels: [] } });
        await publishService(owner, service);
        insurer = await saveInsurer(owner, { name: 'بیمهٔ تکمیلی' });
        // Insurer 27,000,000 · franchise 3,000,000 · free remainder 70,000,000.
        await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 50, ceiling_rials: 30_000_000, franchise_percent: 10 });
    });

    const insured = async (name: string) => {
        const patient = await w.patient(w.clinicId, name);
        await setInsurance(owner, patient, { insurer_id: insurer });
        return patient;
    };
    const claimOf = (treatment: number) => db().selectFrom('insurance_claims').selectAll().where('treatment_id', '=', treatment).executeTakeFirstOrThrow();
    const start = (patient: number) => startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form, plan });

    it('waits for the contract, then opens; the patient\'s plan is only their own part', async () => {
        await setPolicy(w.clinicId, 'service', service, 'contract.before_charge', 'on', w.owner.id);
        const patient = await insured('امید');
        const t = await start(patient);
        expect((await claimOf(t)).status).toBe('awaiting_contract');
        expect(Number((await claimOf(t)).amount)).toBe(27_000_000);
        const p = await db().selectFrom('payment_plans').select('total').where('treatment_id', '=', t).executeTakeFirstOrThrow();
        expect(Number(p.total)).toBe(73_000_000);
        await expect(submitClaim(owner, (await claimOf(t)).id, {})).rejects.toMatchObject({ errors: { claim: expect.any(String) } });

        await transaction((tx) => onContractSigned(tx, w.clinicId, t, w.owner.id));
        expect((await claimOf(t)).status).toBe('open');
        await setPolicy(w.clinicId, 'service', service, 'contract.before_charge', 'off', w.owner.id);
    });

    it('records the insurer\'s payments up to what it owes and charges the shortfall to the patient at close', async () => {
        const patient = await insured('سارا');
        const t = await start(patient);
        const id = (await claimOf(t)).id;
        await submitClaim(owner, id, { submitted_on: localDate(), reference: 'R-12' });
        await expect(receiveClaim(owner, id, { amount: 30_000_000 })).rejects.toMatchObject({ errors: { amount: expect.any(String) } });
        await receiveClaim(owner, id, { amount: 20_000_000 });
        const [line] = (await claimList(w.clinicId)).filter((c) => c.id === id);
        expect(line).toMatchObject({ status: 'submitted', received: 20_000_000, reference: 'R-12' });

        // Before close the treatment's billed total is the whole price, its collected includes the insurer's payment.
        const before = (await ledgerByTreatment(w.clinicId, [t])).get(t)!;
        expect(before).toEqual({ billed: 100_000_000, collected: 20_000_000 });

        expect(await closeClaim(owner, id)).toBe(7_000_000);
        const shortfall = await db().selectFrom('patient_ledger').select(['amount', 'note']).where('ref', '=', `claim:${id}:shortfall`).executeTakeFirstOrThrow();
        expect(Number(shortfall.amount)).toBe(7_000_000);
        // The shortfall moved from the insurer to the patient: the billed total does not count it twice.
        const after = (await ledgerByTreatment(w.clinicId, [t])).get(t)!;
        expect(after.billed).toBe(100_000_000);
        expect(after.collected - before.collected).toBe(0);
        expect((await claimList(w.clinicId, 'closed')).map((c) => c.id)).toContain(id);
        await expect(closeClaim(owner, id)).rejects.toMatchObject({ errors: { claim: expect.any(String) } });

        // The doctor's work for the period counts the insurer's part as billed and its payment as collected.
        const board = await earningsBoard(w.clinicId, localDate(), localDate(), w.clinicianStaffId);
        expect(board.doctors[0].work.billed).toBeGreaterThanOrEqual(100_000_000);
        expect(board.doctors[0].work.collected).toBeGreaterThanOrEqual(20_000_000);
    });

    it('opens no claim for a patient without insurance', async () => {
        const patient = await w.patient(w.clinicId, 'نادر');
        const t = await start(patient);
        expect(await db().selectFrom('insurance_claims').select('id').where('treatment_id', '=', t).execute()).toEqual([]);
    });

    it('hides a clinic\'s claims from another clinic', async () => {
        const t = await start(await insured('مینا'));
        const id = (await claimOf(t)).id;
        const other = await w.user(w.otherOwner);
        await expect(receiveClaim(other, id, { amount: 1 })).rejects.toMatchObject({ status: 404 });
        await expect(closeClaim(other, id)).rejects.toMatchObject({ status: 404 });
        expect(await claimList(w.otherClinicId)).toEqual([]);
        const res = await (await w.as(w.otherOwner)).post(`/insurance-claims/${id}/close`, {});
        expect(res.status).toBe(404);
    });
});
