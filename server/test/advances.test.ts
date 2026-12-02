import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { onContractSigned } from '../src/domain/payments/contractCharge.js';
import { advanceReceipt } from '../src/domain/payments/advances.js';
import { patientLedger } from '../src/domain/payments/ledger.js';
import { receiveAdvance } from '../src/domain/payments/receive.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «پیش‌دریافت درمان» after the consult, taken off the treatment's installments (decisions/0172). */
describe('treatment advances', () => {
    let w: World;
    let serviceId: number;
    const form = { jaw: 'both', bracket: 'metal', months: '18' };
    const plan = { down_percent: 10, split: 'count', count: 4, every_months: 1, first_due_on: localDate() };

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        serviceId = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, base: 500_000_000 } })).toEqual({});
        await publishService(owner, serviceId);
    });

    const installments = async (patient: number) => {
        const p = await db().selectFrom('payment_plans').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow();
        return db()
            .selectFrom('plan_installments as i')
            .leftJoin('payments as pay', (j) => j.onRef('pay.installment_id', '=', 'i.id').on('pay.status', '=', 'paid'))
            .select(['i.seq', 'i.amount', (eb) => eb.fn.coalesce(eb.fn.sum<number>('pay.amount'), eb.lit(0)).as('paid')])
            .where('i.plan_id', '=', p.id)
            .groupBy(['i.id', 'i.seq', 'i.amount'])
            .orderBy('i.seq')
            .execute();
    };

    it('records the advance with its consent and receipt, and refuses it without consent', async () => {
        const desk = await w.user(w.reception);
        const patient = await w.patient(w.clinicId, 'آرش');
        await expect(receiveAdvance(desk, patient, { amount: 50_000_000, method: 'cash', service_id: serviceId })).rejects.toMatchObject({ errors: { consent: expect.any(String) } });
        const id = await receiveAdvance(desk, patient, { amount: 50_000_000, method: 'cash', service_id: serviceId, consent: true });
        const r = await advanceReceipt(w.clinicId, id);
        expect(r.amount).toBe(50_000_000);
        expect(r.consent).toContain('پیش‌دریافت');
        expect(r.applied_to).toBeNull();
        const ledger = await patientLedger(w.clinicId, patient);
        expect(ledger.balance).toBe(-50_000_000);
        expect(ledger.rows[0]).toMatchObject({ kind_label: 'پیش‌دریافت درمان', advance: true });
        // Another clinic never sees it.
        await expect(advanceReceipt(w.otherClinicId, id)).rejects.toMatchObject({ status: 404 });
    });

    it('raises the first installment to the advance and pays it with the advance, once', async () => {
        const desk = await w.user(w.reception);
        const patient = await w.patient(w.clinicId, 'بهار');
        // 10% down is 50 000 000; the advance of 80 000 000 is more, so it becomes the first installment.
        const paid = await receiveAdvance(desk, patient, { amount: 80_000_000, method: 'cash', consent: true });
        const treatment = await startTreatment(await w.user(w.owner), patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, plan });
        const rows = await installments(patient);
        expect(rows[0]).toMatchObject({ seq: 1, amount: 80_000_000 });
        expect(Number(rows[0].paid)).toBe(80_000_000);
        expect(rows.slice(1).reduce((s, r) => s + Number(r.amount), 0)).toBe(420_000_000);
        expect((await advanceReceipt(w.clinicId, paid)).applied_to).toContain('ارتودنسی');
        // Before the contract the advance is a credit; once signed the account owes the treatment less the advance.
        expect((await patientLedger(w.clinicId, patient)).balance).toBe(-80_000_000);
        await transaction((tx) => onContractSigned(tx, w.clinicId, treatment, w.owner.id));
        expect((await patientLedger(w.clinicId, patient)).balance).toBe(420_000_000);
    });

    it('keeps a larger down payment and pays part of it with a smaller advance', async () => {
        const desk = await w.user(w.reception);
        const patient = await w.patient(w.clinicId, 'کاوه');
        await receiveAdvance(desk, patient, { amount: 20_000_000, method: 'cash', service_id: serviceId, consent: true });
        await startTreatment(await w.user(w.owner), patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form, plan });
        const rows = await installments(patient);
        expect(rows[0]).toMatchObject({ amount: 50_000_000 });
        expect(Number(rows[0].paid)).toBe(20_000_000);
    });
});
