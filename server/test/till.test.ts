import { beforeAll, describe, expect, it } from 'vitest';
import { journal } from '../src/domain/payments/accountingExport.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «بستن صندوق» and the export for Sepidar and Hesabfa (decisions/0079). Amounts in rials. */
describe('the till and the accounting export', () => {
    let w: World;
    let patient: number;
    const today = localDate();
    beforeAll(async () => {
        w = await World.build();
        patient = await w.patient();
        const desk = await w.as(w.reception);
        expect((await desk.post(`/patients/${patient}/receive`, { amount: 3_000_000, method: 'cash' })).status).toBe(303);
        expect((await desk.post(`/patients/${patient}/receive`, { amount: 5_000_000, method: 'pos', reference: '123456' })).status).toBe(303);
        expect((await (await w.as(w.finance)).post(`/patients/${patient}/ledger`, { kind: 'refund', amount: 1_000_000, note: 'پس دادن اضافه' })).status).toBe(303);
    });

    it('sums the day by method, takes refunds from the cash, and closes once with a reason for a difference', async () => {
        const desk = await w.as(w.reception);
        const till = (await desk.page('/payments/till')).body.props.till;
        expect(till.methods.find((m: { method: string }) => m.method === 'cash').amount).toBe(3_000_000);
        expect(till.methods.find((m: { method: string }) => m.method === 'pos').amount).toBe(5_000_000);
        expect(till).toMatchObject({ refunds: 1_000_000, expected_cash: 2_000_000, closure: null });
        expect((await desk.post('/payments/till', { day: today, counted_cash: 1_900_000 })).status).toBe(422);
        expect((await desk.post('/payments/till', { day: '2999-01-01', counted_cash: 0 })).status).toBe(422);
        expect((await desk.post('/payments/till', { day: today, counted_cash: 1_900_000, note: 'صد هزار تومان کم' })).status).toBe(303);
        expect((await desk.post('/payments/till', { day: today, counted_cash: 2_000_000 })).status).toBe(422);
        // Money taken after closing is shown, not hidden.
        expect((await desk.post(`/patients/${patient}/receive`, { amount: 2_000_000, method: 'cash' })).status).toBe(303);
        const closed = (await desk.page('/payments/till')).body.props;
        expect(closed.till.closure).toMatchObject({ expected_cash: 2_000_000, counted_cash: 1_900_000, difference: -100_000 });
        expect(closed.till.after_close).toBe(2_000_000);
        expect(closed.accounting).toBeNull();
        expect(closed.history[0]).toMatchObject({ day: today, difference: -100_000 });
    });

    it('exports the ledger as balanced pairs with the clinic\'s codes, for finance only', async () => {
        const finance = await w.as(w.finance);
        expect((await finance.put('/payments/accounting-codes', { cash: 'abc' })).status).toBe(422);
        expect((await finance.put('/payments/accounting-codes', { patients: '1301', income: '6101', cash: '1101', pos: '1102' })).status).toBe(303);
        const lines = await journal(w.clinicId, today, today);
        expect(lines.reduce((n, l) => n + l.debit, 0)).toBe(lines.reduce((n, l) => n + l.credit, 0));
        expect(lines.filter((l) => l.debit === 5_000_000).map((l) => l.account)).toEqual(['1102']);
        expect(lines.filter((l) => l.credit === 1_000_000).map((l) => l.account)).toEqual(['1101']);
        expect(lines.some((l) => l.account.includes('درگاه'))).toBe(false);
        const file = await finance.get(`/payments/export?format=sepidar&from=${today}&to=${today}`);
        expect(file.status).toBe(200);
        expect(file.headers['content-type']).toContain('text/csv');
        expect(file.text.split('\r\n')[0]).toBe('﻿شماره سند,تاریخ,کد حساب,شرح,بدهکار,بستانکار');
        expect((await finance.get(`/payments/export?format=hesabfa&from=${today}&to=${today}`)).text).toContain('دفتر بیماران');
        expect((await (await w.as(w.reception)).get(`/payments/export?format=sepidar&from=${today}&to=${today}`)).status).toBe(403);
    });
});
