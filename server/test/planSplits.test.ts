import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { ledgerBalance } from '../src/domain/payments/ledger.js';
import { splitRest } from '../src/domain/payments/plans.js';
import { World } from './world.js';

/** Plans split by count, amount or percent; one sum for several installments (decisions/0077). Rials. */
describe('splitting the rest of a plan', () => {
    it('by count, by a fixed amount each, or by a percent of the rest each', () => {
        expect(splitRest({ total: 100_000_000, down_payment: 0, split: 'count', count: 4 })).toEqual({ count: 4, each: 25_000_000 });
        expect(splitRest({ total: 100_000_000, down_payment: 20_000_000, split: 'amount', installment_amount: 30_000_000 })).toEqual({ count: 3, each: 30_000_000 });
        expect(splitRest({ total: 100_000_000, down_payment: 0, split: 'percent', percent: 30 })).toEqual({ count: 4, each: 30_000_000 });
        expect(() => splitRest({ total: 100_000_000, down_payment: 0, split: 'amount', installment_amount: 1_000_000 })).toThrow();
        expect(() => splitRest({ total: 100_000_000, down_payment: 0, split: 'percent', percent: null })).toThrow();
    });
});

describe('plans by amount or percent, and paying several installments', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const installments = async (patient: number) =>
        db().selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select(['i.id', 'i.amount', 'p.id as plan']).where('p.patient_id', '=', patient).orderBy('i.seq').execute();

    it('makes the schedule from a down payment percent and an amount per installment', async () => {
        const patient = await w.patient();
        const desk = await w.as(w.reception);
        const r = await desk.post(`/patients/${patient}/plans`, { title: 'ثابت', total: 100_000_000, down_percent: 20, split: 'amount', installment_amount: 30_000_000, first_due_on: '2026-01-01' });
        expect(r.status).toBe(303);
        expect((await installments(patient)).map((i) => i.amount)).toEqual([20_000_000, 30_000_000, 30_000_000, 20_000_000]);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'x', total: 100_000_000, split: 'percent', percent: 1, first_due_on: '2026-01-01' })).status).toBe(422);
    });

    it('spreads one sum over the chosen installments oldest first, once per form, and completes the plan', async () => {
        const patient = await w.patient();
        const desk = await w.as(w.reception);
        await desk.post(`/patients/${patient}/plans`, { title: 'ثابت', total: 90_000_000, split: 'count', count: 3, first_due_on: '2026-01-01' });
        const [a, b, c] = await installments(patient);
        // Two of three, chosen; a little more than one of them.
        const key = randomUUID();
        expect((await desk.post(`/plans/${a.plan}/payments`, { amount: 70_000_000, method: 'cash', installment_ids: [b.id, c.id] })).status).toBe(422);
        expect((await desk.post(`/plans/${a.plan}/payments`, { amount: 40_000_000, method: 'cash', installment_ids: [c.id, b.id], request_key: key })).status).toBe(303);
        expect((await desk.post(`/plans/${a.plan}/payments`, { amount: 40_000_000, method: 'cash', installment_ids: [c.id, b.id], request_key: key })).status).toBe(303);
        const paid = await db().selectFrom('payments').select(['installment_id', 'amount']).where('patient_id', '=', patient).orderBy('id').execute();
        expect(paid).toEqual([{ installment_id: b.id, amount: 30_000_000 }, { installment_id: c.id, amount: 10_000_000 }]);
        // «همه»: what is left on every one.
        expect((await desk.post(`/plans/${a.plan}/payments`, { amount: 50_000_000, method: 'pos' })).status).toBe(303);
        expect((await db().selectFrom('payment_plans').select('status').where('id', '=', a.plan).executeTakeFirstOrThrow()).status).toBe('completed');
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(0);
        expect((await desk.post(`/plans/${a.plan}/payments`, { amount: 1_000_000, method: 'cash' })).status).toBe(422);
        expect((await (await w.as(w.otherOwner)).post(`/plans/${a.plan}/payments`, { amount: 1_000, method: 'cash' })).status).toBe(404);
    });
});
