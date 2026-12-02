import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { ledgerBalance } from '../src/domain/payments/ledger.js';
import { receivePayment } from '../src/domain/payments/receive.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** «ثبت دریافت» (decisions/0074). Amounts in rials. */
describe('receiving money at the desk', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return Object.keys((e as ValidationError).errors);
    };
    const paymentsOf = (patient: number) => db().selectFrom('payments').selectAll().where('patient_id', '=', patient).orderBy('id').execute();

    it('takes money on account once per form, however often it is sent', async () => {
        const patient = await w.patient();
        const desk = await w.user(w.reception);
        const request_key = randomUUID();
        const first = await receivePayment(desk, patient, { amount: 5_000_000, method: 'cash', request_key });
        expect(await receivePayment(desk, patient, { amount: 5_000_000, method: 'cash', request_key })).toBe(first);
        expect(await paymentsOf(patient)).toHaveLength(1);
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(-5_000_000);
        // Over HTTP: the desk records, the assistant cannot.
        expect((await (await w.as(w.reception)).post(`/patients/${patient}/receive`, { amount: 1_000_000, method: 'pos', reference: '123456789012' })).status).toBe(303);
        expect((await (await w.as(w.assistant)).post(`/patients/${patient}/receive`, { amount: 1_000_000, method: 'cash' })).status).toBe(403);
        expect((await paymentsOf(patient)).map((p) => [p.method, p.reference])).toEqual([['cash', null], ['pos', '123456789012']]);
    });

    it('asks before taking a tracking code or reader reference a second time', async () => {
        const [a, b] = [await w.patient(), await w.patient()];
        const desk = await w.user(w.reception);
        expect(await errorsOf(receivePayment(desk, a, { amount: 2_000_000, method: 'card' }))).toEqual(['tracking_code']);
        await receivePayment(desk, a, { amount: 2_000_000, method: 'card', tracking_code: '۸۸۷۷۶۶', card_last4: '1234' });
        expect(await errorsOf(receivePayment(desk, b, { amount: 2_000_000, method: 'card', tracking_code: '887766' }))).toEqual(['tracking_code']);
        await receivePayment(desk, b, { amount: 2_000_000, method: 'card', tracking_code: '887766', confirm_duplicate: true });
        await receivePayment(desk, a, { amount: 1_000_000, method: 'pos', reference: '445566' });
        expect(await errorsOf(receivePayment(desk, b, { amount: 1_000_000, method: 'pos', reference: '445566' }))).toEqual(['reference']);
        expect((await paymentsOf(a))[0]).toMatchObject({ tracking_code: '887766', card_pan: '****1234' });
    });

    it('pays a visit or an installment of this patient only, and no more than is left on an installment', async () => {
        const [patient, other] = [await w.patient(), await w.patient()];
        const desk = await w.as(w.reception);
        await desk.post(`/patients/${patient}/plans`, { title: 'ارتودنسی', total: 20_000_000, count: 2, first_due_on: '2026-01-01' });
        const [first] = await db().selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select('i.id').where('p.patient_id', '=', patient).orderBy('i.seq').execute();
        const user = await w.user(w.reception);
        expect(await errorsOf(receivePayment(user, other, { amount: 1_000_000, method: 'cash', installment_id: first.id }))).toEqual(['installment_id']);
        expect(await errorsOf(receivePayment(user, patient, { amount: 11_000_000, method: 'cash', installment_id: first.id }))).toEqual(['amount']);
        await receivePayment(user, patient, { amount: 10_000_000, method: 'cash', installment_id: first.id });
        const start = new Date(Date.now() + 86400_000);
        const visit = Number(
            (await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: start.toISOString().slice(0, 10), starts_at: start, ends_at: new Date(start.getTime() + 1800_000), status: 'confirmed' }).executeTakeFirstOrThrow()).insertId,
        );
        expect(await errorsOf(receivePayment(user, other, { amount: 1_000_000, method: 'cash', appointment_id: visit }))).toEqual(['appointment_id']);
        // A visit that does not exist is the same mistake; only that 404 is turned into it (review 2026-11-15).
        expect(await errorsOf(receivePayment(user, patient, { amount: 1_000_000, method: 'cash', appointment_id: 999_999_999 }))).toEqual(['appointment_id']);
        expect(await errorsOf(receivePayment(user, patient, { amount: 1_000_000, method: 'cash', appointment_id: visit, installment_id: first.id }))).toEqual(['installment_id']);
        await receivePayment(user, patient, { amount: 1_000_000, method: 'cash', appointment_id: visit });
        expect((await paymentsOf(patient)).map((p) => [p.installment_id, p.appointment_id])).toEqual([[first.id, null], [null, visit]]);
        // Plan charged 20M, paid 10M + 1M.
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(9_000_000);
    });

    it('lets the clinic read and type amounts in rials; what is stored does not change', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.page('/patients')).body.props.moneyUnit).toBe('toman');
        const profile = await db().selectFrom('clinics').select(['name']).where('id', '=', w.clinicId).executeTakeFirstOrThrow();
        expect((await owner.put('/settings/clinic', { name: profile.name, money_unit: 'rial' })).status).toBe(303);
        expect((await owner.page('/patients')).body.props.moneyUnit).toBe('rial');
        expect((await owner.put('/settings/clinic', { name: profile.name, money_unit: 'dollar' })).status).toBe(422);
    });
});
