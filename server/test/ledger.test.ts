import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { ledgerBalance, patientLedger, postPayment } from '../src/domain/payments/ledger.js';
import { recordPayment } from '../src/domain/payments/receive.js';
import { completeVisit } from '../src/domain/scheduling/booking.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The patient's append-only ledger (decisions/0073). Amounts in rials. */
describe('patient ledger', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const sumOfRows = async (patient: number) => Number((await db().selectFrom('patient_ledger').select((eb) => eb.fn.sum<number>('effect').as('s')).where('patient_id', '=', patient).executeTakeFirst())?.s ?? 0);
    const kinds = async (patient: number) => (await patientLedger(w.clinicId, patient)).rows.map((r) => [r.kind, r.amount]).reverse();
    const booked = async (patient: number) => {
        const start = new Date(Date.now() + 3600_000);
        const r = await db()
            .insertInto('appointments')
            .values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1800_000), status: 'confirmed' })
            .executeTakeFirstOrThrow();
        return Number(r.insertId);
    };

    it('charges a plan, takes its payments and forgives what was left when it is cancelled', async () => {
        const patient = await w.patient();
        const desk = await w.as(w.reception);
        await desk.post(`/patients/${patient}/plans`, { title: 'ارتودنسی ثابت', total: 90_000_000, count: 3, first_due_on: '2026-01-01' });
        const [first] = await db().selectFrom('plan_installments as i').innerJoin('payment_plans as p', 'p.id', 'i.plan_id').select(['i.id', 'p.id as plan']).where('p.patient_id', '=', patient).orderBy('i.seq').execute();
        await desk.post(`/installments/${first.id}/payments`, { amount: 30_000_000, method: 'pos' });
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(60_000_000);
        await desk.post(`/plans/${first.plan}/cancel`, { reason: 'درمان در مطب دیگر' });
        expect(await kinds(patient)).toEqual([['charge', 90_000_000], ['payment', 30_000_000], ['forgiveness', 60_000_000]]);
        const ledger = await patientLedger(w.clinicId, patient);
        expect(ledger.balance).toBe(0);
        expect(ledger.balance).toBe(await sumOfRows(patient));
    });

    it('holds a visit paid in advance as a credit and charges the fee once the visit is done', async () => {
        const patient = await w.patient();
        const appointment = await booked(patient);
        const fee = 3_000_000;
        await db().updateTable('appointment_types').set({ fee }).where('id', '=', await w.typeId('consult')).execute();
        const payment = await recordPayment(await w.user(w.reception), appointment, { amount: fee, method: 'cash' });
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(-fee);
        // A retry (a second callback, a second click) writes nothing more.
        await transaction((tx) => postPayment(tx, payment));
        await completeVisit(await w.user(w.owner), appointment);
        expect(await kinds(patient)).toEqual([['payment', fee], ['charge', fee]]);
        expect(await ledgerBalance(db(), w.clinicId, patient)).toBe(0);
    });

    it('lets finance, not the desk, adjust and reverse by hand with a reason; payments are not reversed', async () => {
        const patient = await w.patient();
        const finance = await w.as(w.finance);
        expect((await (await w.as(w.reception)).post(`/patients/${patient}/ledger`, { kind: 'discount', amount: 5_000_000, note: 'تخفیف خانوادگی' })).status).toBe(403);
        expect((await finance.post(`/patients/${patient}/ledger`, { kind: 'discount', amount: 5_000_000, note: '' })).status).toBe(422);
        expect((await finance.post(`/patients/${patient}/ledger`, { kind: 'payment', amount: 5_000_000, note: 'پرداخت دستی' })).status).toBe(422);
        expect((await finance.post(`/patients/${patient}/ledger`, { kind: 'charge', amount: 20_000_000, note: 'هزینهٔ دستگاه' })).status).toBe(303);
        expect((await finance.post(`/patients/${patient}/ledger`, { kind: 'discount', amount: 5_000_000, note: 'تخفیف خانوادگی' })).status).toBe(303);
        const discount = (await patientLedger(w.clinicId, patient)).rows[0];
        expect((await finance.post(`/ledger/${discount.id}/reverse`, { reason: 'اشتباه ثبت شد' })).status).toBe(303);
        expect((await finance.post(`/ledger/${discount.id}/reverse`, { reason: 'دوباره' })).status).toBe(422);
        const ledger = await patientLedger(w.clinicId, patient);
        expect(ledger.rows.map((r) => [r.kind, r.effect, r.reversed, r.reversible])).toEqual([
            ['reversal', 5_000_000, false, false],
            ['discount', -5_000_000, true, false],
            ['charge', 20_000_000, false, true],
        ]);
        expect(ledger.balance).toBe(20_000_000);
        expect(ledger.rows[0].balance_after).toBe(20_000_000);

        const paid = await recordPayment(await w.user(w.finance), await booked(patient), { amount: 1_000_000, method: 'cash' });
        const row = await db().selectFrom('patient_ledger').select('id').where('payment_id', '=', paid).executeTakeFirstOrThrow();
        expect((await finance.post(`/ledger/${row.id}/reverse`, { reason: 'اشتباه' })).status).toBe(422);
        // The page shows the ledger to who records payments, and the form to who may adjust.
        expect((await finance.page(`/patients/${patient}`)).body.props.ledger).toMatchObject({ balance: 19_000_000, can_adjust: true });
        expect((await (await w.as(w.reception)).page(`/patients/${patient}`)).body.props.ledger).toMatchObject({ can_adjust: false });
        expect((await (await w.as(w.assistant)).page(`/patients/${patient}`)).body.props.ledger).toBeNull();
    });

    it('is never updated or deleted by the code', () => {
        const offenders: string[] = [];
        const walk = (dir: string) => {
            for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, f.name);
                if (f.isDirectory()) walk(p);
                else if (/\.ts$/.test(f.name) && /(updateTable|deleteFrom)\(\s*'patient_ledger/.test(fs.readFileSync(p, 'utf8'))) offenders.push(p);
            }
        };
        walk(path.resolve(__dirname, '../src'));
        expect(offenders).toEqual([]);
    });
});
