import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { db } from '../src/db/index.js';
import { confirmSignature, requestSignature } from '../src/domain/patients/signatures.js';
import { bookingLock } from '../src/domain/payments/bookingLock.js';
import { setPolicy } from '../src/domain/policies/policies.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { startFakeCore } from './fakeCore.js';
import { World } from './world.js';

/** «قرارداد پیش از بدهی»: the treatment's plan is owed only once its contract is signed (decisions/0171). */
describe('contract before charge', () => {
    let w: World;
    let core: Awaited<ReturnType<typeof startFakeCore>>;
    let serviceId: number;
    const saved = { ...config.core };
    const settings = config.core as { url: string; clientId: string; clientSecret: string };
    const form = { jaw: 'both', bracket: 'metal', months: '18' };
    // The first installment fell due a week ago, so an owed plan would already be overdue.
    const plan = () => ({ down_percent: 20, split: 'count', count: 4, every_months: 1, first_due_on: addDays(localDate(), -7) });

    beforeAll(async () => {
        w = await World.build();
        core = await startFakeCore('ortho-clinic', 'clinic-secret');
        Object.assign(settings, { url: core.url, clientId: 'ortho-clinic', clientSecret: 'clinic-secret' });
        core.api.accounts.set('acc-1', { id: 'acc-1', name: 'مطب نمونه', external_ref: String(w.clinicId), owner: null, balance_rials: 1_000_000, active: true });
        await db().updateTable('clinics').set({ core_account_id: 'acc-1' }).where('id', '=', w.clinicId).execute();
        const owner = await w.user(w.owner);
        serviceId = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, base: 500_000_000 } })).toEqual({});
        await publishService(owner, serviceId);
    });
    afterAll(async () => {
        Object.assign(settings, saved);
        await core.close();
    });

    const lastCode = () => [...core.api.messages.values()].at(-1)!.text.match(/(\d{6})/)![1];
    const start = async (name: string) => {
        const patient = await w.patient(w.clinicId, name);
        await db().updateTable('patients').set({ mobile: '09351234567', birth_date: '1990-01-01' }).where('id', '=', patient).execute();
        const treatment = await startTreatment(await w.user(w.owner), patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, plan: plan() });
        return { patient, treatment };
    };
    const planOf = (patient: number) => db().selectFrom('payment_plans').select(['id', 'status']).where('patient_id', '=', patient).executeTakeFirstOrThrow();
    const charges = (patient: number) => db().selectFrom('patient_ledger').select(['amount', 'ref']).where('patient_id', '=', patient).where('kind', '=', 'charge').execute();
    const sign = async (patient: number, treatment: number) => {
        const desk = await w.user(w.reception);
        const sent = await requestSignature(desk, patient, { template: 'treatment_contract', source_id: treatment, signer: 'patient' });
        return confirmSignature(desk, sent.id, { code: lastCode() });
    };

    it('keeps the plan waiting with its schedule, owing nothing and locking nothing, until the contract is signed', async () => {
        const { patient, treatment } = await start('امید');
        expect((await planOf(patient)).status).toBe('awaiting_contract');
        expect(await db().selectFrom('plan_installments').select('id').where('plan_id', '=', (await planOf(patient)).id).execute()).toHaveLength(5);
        expect(await charges(patient)).toEqual([]);
        expect(await bookingLock(db(), w.clinicId, patient, null)).toBeNull();

        await sign(patient, treatment);
        expect((await planOf(patient)).status).toBe('active');
        const owed = await charges(patient);
        expect(owed.map((c) => Number(c.amount))).toEqual([500_000_000]);

        // A second signed contract (a re-sign) charges nothing more.
        await sign(patient, treatment);
        expect(await charges(patient)).toHaveLength(1);
        const audits = await db().selectFrom('audit_logs').select('action').where('action', '=', 'plan.activated').execute();
        expect(audits.length).toBeGreaterThanOrEqual(1);
    });

    it('charges at the start when the clinic switches the rule off', async () => {
        await setPolicy(w.clinicId, 'service', serviceId, 'contract.before_charge', 'off', w.owner.id);
        const { patient } = await start('نسیم');
        expect((await planOf(patient)).status).toBe('active');
        expect((await charges(patient)).map((c) => Number(c.amount))).toEqual([500_000_000]);
    });
});
