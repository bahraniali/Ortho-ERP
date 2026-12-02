import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addJalaliMonths, buildSchedule } from '../src/domain/payments/plans.js';
import { World } from './world.js';

/** Installment plans (decisions/0024). Amounts in rials. */
describe('installment schedule', () => {
    it('steps Persian months and keeps the day, or the month\'s last day', () => {
        expect(addJalaliMonths('2026-05-21', 1)).toBe('2026-06-21'); // 31 Ordibehesht → 31 Khordad
        expect(addJalaliMonths('2026-09-22', 1)).toBe('2026-10-22'); // 31 Shahrivar → 30 Mehr
        expect(addJalaliMonths('2026-03-21', 12)).toBe('2027-03-21'); // 1 Farvardin, a year on
    });

    it('rounds installments to thousands of tomans; the last takes the rest', () => {
        const s = buildSchedule({ total: 100_000_000, down_payment: 30_000_000, count: 3, first_due_on: '2026-10-25', every_months: 1 });
        expect(s.map((r) => r.amount)).toEqual([30_000_000, 23_330_000, 23_330_000, 23_340_000]);
        expect(s.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
        expect(s[0].due_on).toBe('2026-10-25');
        expect(s[1].due_on).toBe(addJalaliMonths('2026-10-25', 1));
        expect(s.reduce((n, r) => n + r.amount, 0)).toBe(100_000_000);
        const plain = buildSchedule({ total: 60_000_000, down_payment: 0, count: 2, first_due_on: '2026-10-25', every_months: 2 });
        expect(plain).toEqual([{ seq: 1, due_on: '2026-10-25', amount: 30_000_000 }, { seq: 2, due_on: addJalaliMonths('2026-10-25', 2), amount: 30_000_000 }]);
    });
});

describe('installment plans', () => {
    let w: World;
    let patient: number;

    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    it('reception agrees a plan; the patient page shows it; bad amounts are refused', async () => {
        const desk = await w.as(w.reception);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'x', total: 50_000_000, down_payment: 50_000_000, count: 2, first_due_on: '2026-01-01' })).status).toBe(422);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'x', total: 50_000, count: 10, first_due_on: '2026-01-01' })).status).toBe(422);
        const other = await w.patient(w.otherClinicId);
        expect((await desk.post(`/patients/${other}/plans`, { title: 'x', total: 50_000_000, count: 2, first_due_on: '2026-01-01' })).status).toBe(404);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'ارتودنسی ثابت', total: 90_000_000, down_payment: 30_000_000, count: 2, first_due_on: '2020-01-01' })).status).toBe(303);
        const page = await desk.page(`/patients/${patient}`);
        const [plan] = page.body.props.plans;
        expect(plan).toMatchObject({ title: 'ارتودنسی ثابت', total: 90_000_000, paid: 0, remaining: 90_000_000, status: 'active' });
        expect(plan.installments.map((i: { amount: number; state: string }) => [i.amount, i.state])).toEqual([[30_000_000, 'overdue'], [30_000_000, 'overdue'], [30_000_000, 'overdue']]);
        expect(plan.overdue).toBe(90_000_000);
        expect((await (await w.as(w.assistant)).page(`/patients/${patient}`)).body.props.plans).toBeNull();
    });

    it('takes payments up to what is left on each installment, then completes the plan', async () => {
        const desk = await w.as(w.reception);
        const [first, second, third] = await db().selectFrom('plan_installments').select(['id']).orderBy('seq').execute();
        expect((await desk.post(`/installments/${first.id}/payments`, { amount: 40_000_000, method: 'cash' })).status).toBe(422);
        expect((await desk.post(`/installments/${first.id}/payments`, { amount: 10_000_000, method: 'pos' })).status).toBe(303);
        let plan = (await desk.page(`/patients/${patient}`)).body.props.plans[0];
        expect(plan.installments[0]).toMatchObject({ paid: 10_000_000, remaining: 20_000_000, state: 'overdue' });
        expect(plan.paid).toBe(10_000_000);
        const finance = await w.as(w.finance);
        const overdue = (await finance.page('/payments')).body.props.overdue;
        expect(overdue.map((o: { remaining: number }) => o.remaining)).toEqual([20_000_000, 30_000_000, 30_000_000]);
        for (const [id, amount] of [[first.id, 20_000_000], [second.id, 30_000_000], [third.id, 30_000_000]]) {
            // A card transfer at the desk names its tracking code (decisions/0074).
            expect((await finance.post(`/installments/${id}/payments`, { amount, method: 'card', tracking_code: `7000${id}` })).status).toBe(303);
        }
        plan = (await desk.page(`/patients/${patient}`)).body.props.plans[0];
        expect(plan).toMatchObject({ status: 'completed', paid: 90_000_000, remaining: 0, overdue: 0 });
        expect((await desk.post(`/installments/${first.id}/payments`, { amount: 1000, method: 'cash' })).status).toBe(422);
        expect((await (await w.as(w.otherOwner)).post(`/installments/${first.id}/payments`, { amount: 1000, method: 'cash' })).status).toBe(404);
        const recorded = await db().selectFrom('payments').select(['installment_id', 'appointment_id', 'status']).where('patient_id', '=', patient).execute();
        expect(recorded).toHaveLength(4);
        expect(recorded.every((p) => p.installment_id && p.appointment_id === null && p.status === 'paid')).toBe(true);
    });

    it('cancels with a reason and keeps what was paid', async () => {
        const desk = await w.as(w.reception);
        await desk.post(`/patients/${patient}/plans`, { title: 'الاینر', total: 20_000_000, count: 2, first_due_on: '2099-01-01' });
        const plan = (await desk.page(`/patients/${patient}`)).body.props.plans[0];
        expect(plan.installments[0].state).toBe('upcoming');
        await desk.post(`/installments/${plan.installments[0].id}/payments`, { amount: 5_000_000, method: 'cash' });
        expect((await desk.post(`/plans/${plan.id}/cancel`, { reason: '' })).status).toBe(422);
        expect((await desk.post(`/plans/${plan.id}/cancel`, { reason: 'درمان عوض شد' })).status).toBe(303);
        const after = (await desk.page(`/patients/${patient}`)).body.props.plans[0];
        expect(after).toMatchObject({ status: 'cancelled', paid: 5_000_000, overdue: 0, cancel_reason: 'درمان عوض شد' });
        expect((await desk.post(`/installments/${plan.installments[1].id}/payments`, { amount: 1000, method: 'cash' })).status).toBe(422);
    });
});

/** Large amounts (decisions/0043): a big clinic's contract is above what INT columns held. */
describe('amounts above the old INT ceiling', () => {
    let w: World;
    let patient: number;

    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
    });

    it('keeps a 5-billion-rial plan and a 2.5-billion-rial payment exactly; refuses past the cap', async () => {
        const desk = await w.as(w.reception);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'x', total: 100_000_000_001, count: 2, first_due_on: '2099-01-01' })).status).toBe(422);
        expect((await desk.post(`/patients/${patient}/plans`, { title: 'ارتودنسی جراحی', total: 5_000_000_000, count: 2, first_due_on: '2099-01-01' })).status).toBe(303);
        const plan = (await desk.page(`/patients/${patient}`)).body.props.plans[0];
        expect(plan).toMatchObject({ total: 5_000_000_000, remaining: 5_000_000_000 });
        expect(plan.installments.map((i: { amount: number }) => i.amount)).toEqual([2_500_000_000, 2_500_000_000]);
        expect((await desk.post(`/installments/${plan.installments[0].id}/payments`, { amount: 2_500_000_000, method: 'pos' })).status).toBe(303);
        const paid = await db().selectFrom('payments').select('amount').where('installment_id', '=', plan.installments[0].id).executeTakeFirstOrThrow();
        expect(paid.amount).toBe(2_500_000_000);
        expect((await desk.page(`/patients/${patient}`)).body.props.plans[0]).toMatchObject({ paid: 2_500_000_000, remaining: 2_500_000_000 });
    });

    it('saves a plan as the form sends it: only the chosen split reads its field', async () => {
        const desk = await w.as(w.reception);
        // The form sends every split's field; only the chosen split's is read (an amount of 0 while splitting by count).
        const asTheFormSends = await desk.post(`/patients/${await w.patient(w.clinicId, 'فرم')}/plans`, { title: 'فرم', total: 20_000_000, down_payment: 0, down_percent: null, split: 'count', count: 2, installment_amount: 0, percent: 10, first_due_on: '2026-01-01', every_months: 1 });
        expect([302, 303], JSON.stringify(asTheFormSends.body)).toContain(asTheFormSends.status);
    });
});
