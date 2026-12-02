import { beforeAll, describe, expect, it } from 'vitest';
import { db, transaction } from '../src/db/index.js';
import { journal } from '../src/domain/payments/accountingExport.js';
import { adjustLedger, patientLedger, reverseEntry } from '../src/domain/payments/ledger.js';
import { insertPlan, parsePlan } from '../src/domain/payments/plans.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** Numbered invoices and pre-invoices beside the ledger (decisions/0262). */
describe('invoices', () => {
    let w: World;
    const invoicesOf = (patient: number) => db().selectFrom('patient_invoices').select(['series', 'number', 'kind', 'amount', 'ledger_id', 'corrects_id']).where('patient_id', '=', patient).orderBy('id').execute();

    beforeAll(async () => {
        w = await World.build();
    });

    it('numbers each charge in order, corrects a reversed one with a new number, and leaves other rows alone', async () => {
        const finance = await w.user(w.finance);
        const patient = await w.patient();
        const first = await adjustLedger(finance, patient, { kind: 'charge', amount: 1_000_000, note: 'عکس' });
        const second = await adjustLedger(finance, patient, { kind: 'charge', amount: 2_000_000, note: 'قالب' });
        await adjustLedger(finance, patient, { kind: 'discount', amount: 100_000, note: 'تخفیف خانوادگی' });
        const reversal = await reverseEntry(finance, first, { reason: 'اشتباه ثبت شد' });
        const rows = await invoicesOf(patient);
        expect(rows.map((r) => [r.series, r.number, r.kind, r.ledger_id])).toEqual([
            ['invoice', 1, 'charge', first],
            ['invoice', 2, 'charge', second],
            ['invoice', 3, 'correction', reversal],
        ]);
        expect(rows[2].corrects_id).toBe((await db().selectFrom('patient_invoices').select('id').where('ledger_id', '=', first).executeTakeFirstOrThrow()).id);
        // Another clinic counts from one.
        const other = await w.patient(w.otherClinicId);
        await transaction(async (tx) => {
            await insertPlan(tx, { clinicId: w.otherClinicId, patientId: other, userId: w.otherOwner.id }, parsePlan({ title: 'برنامه', total: 3_000_000, down_payment: 0, split: 'count', count: 3, every_months: 1, first_due_on: addDays(localDate(), 30) }));
        });
        expect((await invoicesOf(other)).map((r) => [r.series, r.number])).toEqual([['invoice', 1]]);
        // The ledger shows the number; the balance is still only the ledger's.
        const ledger = await patientLedger(w.clinicId, patient);
        expect(ledger.balance).toBe(2_000_000 - 100_000);
        expect(ledger.rows.find((r) => r.id === second)?.invoice_no).toBe(2);
    });

    it('gives a plan waiting for its contract a pre-invoice from its own series, and puts invoice numbers in the export', async () => {
        const patient = await w.patient(w.clinicId, 'پیش');
        await transaction(async (tx) => {
            await insertPlan(tx, { clinicId: w.clinicId, patientId: patient, userId: w.owner.id }, parsePlan({ title: 'ارتودنسی', total: 50_000_000, down_payment: 0, split: 'count', count: 5, every_months: 1, first_due_on: addDays(localDate(), 30) }), { awaitingContract: true });
        });
        expect((await invoicesOf(patient)).map((r) => [r.series, r.number, r.kind])).toEqual([['pre', 1, 'plan']]);
        const lines = await journal(w.clinicId, localDate(), localDate());
        expect(lines.filter((l) => l.description.includes('صورت‌حساب 2 ')).length).toBe(2);
        expect(lines.some((l) => l.description.includes('پیش'))).toBe(false);
    });
});
