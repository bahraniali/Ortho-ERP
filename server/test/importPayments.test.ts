import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { previewImport, runImport } from '../src/domain/patients/import.js';
import { World } from './world.js';

/** Payments from the previous software (decisions/0124): matched to patients, in the unit the person names. */
describe('importing payments', () => {
    let w: World;
    let mina: number;
    beforeAll(async () => {
        w = await World.build();
        mina = await w.patient(w.clinicId, 'مینا');
        await db().updateTable('patients').set({ mobile: '09121112233' }).where('id', '=', mina).execute();
    });
    const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(',')).join('\n'));

    it('needs the date, a patient column and the amount once, in toman or in rials', async () => {
        const owner = await w.user(w.owner);
        const p = await previewImport(owner, 'payments', 'pay.csv', csv([['موبایل', 'تاریخ', 'مبلغ'], ['09121112233', '1403/05/10', '500000']]));
        // A bare «مبلغ» is not guessed: the person says which unit it is.
        expect(p.mapping.amount_rial).toBeNull();
        expect(p.mapping.amount_toman).toBeNull();
        await expect(runImport(owner, p.batch, p.mapping, true)).rejects.toMatchObject({ errors: { mapping: expect.stringContaining('تومان') } });
        await expect(runImport(owner, p.batch, { ...p.mapping, amount_toman: 2, amount_rial: 2 }, true)).rejects.toMatchObject({ errors: { mapping: expect.any(String) } });
    });

    it('books each paid payment on its day with its ledger row, once, and changes nothing on a dry run', async () => {
        const owner = await w.user(w.owner);
        const file = csv([
            ['موبایل', 'تاریخ پرداخت', 'مبلغ (تومان)', 'روش', 'شرح'],
            ['09121112233', '1403/05/10', '"۱,۲۰۰,۰۰۰"', 'کارتخوان', 'قسط اول'],
            ['09121112233', '1403/06/10', '800000', 'نقد', ''],
            ['09121112233', '1403/06/10', '800000', 'نقد', ''],
            ['09129999999', '1403/06/10', '800000', 'نقد', ''],
            ['09121112233', 'دیروز', '800000', 'نقد', ''],
        ]);
        const p = await previewImport(owner, 'payments', 'pay.csv', file);
        expect(p.mapping).toMatchObject({ mobile: 0, date: 1, amount_toman: 2, method: 3, note: 4 });
        const check = await runImport(owner, p.batch, p.mapping, true);
        expect(check).toMatchObject({ created: 2, skipped: [{ row: 4 }], errors: [{ row: 5 }, { row: 6 }] });
        expect(await db().selectFrom('payments').select('id').where('patient_id', '=', mina).execute()).toEqual([]);

        const done = await runImport(owner, p.batch, p.mapping, false);
        expect(done.created).toBe(2);
        const pays = await db().selectFrom('payments').select(['amount', 'method', 'status', 'note', 'paid_at']).where('patient_id', '=', mina).orderBy('paid_at').execute();
        expect(pays.map((x) => [Number(x.amount), x.method, x.status])).toEqual([[12_000_000, 'pos', 'paid'], [8_000_000, 'cash', 'paid']]);
        expect(pays[0].note).toBe('انتقال از نرم‌افزار قبلی · قسط اول');
        const ledger = await db().selectFrom('patient_ledger').select(['kind', 'amount']).where('patient_id', '=', mina).orderBy('id').execute();
        expect(ledger.map((l) => [l.kind, Math.abs(Number(l.amount))])).toEqual([['payment', 12_000_000], ['payment', 8_000_000]]);

        // The same file again: every row is already there.
        const again = await previewImport(owner, 'payments', 'pay.csv', file);
        expect((await runImport(owner, again.batch, again.mapping, false)).created).toBe(0);
        expect(await db().selectFrom('notifications').select('id').where('patient_id', '=', mina).execute()).toEqual([]);
    });
});
