import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { journal } from '../src/domain/payments/accountingExport.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «قرارداد پزشک» (decisions/0339): the contract's terms on a settlement, advances and charges, payments and the statement. Rials. */
describe('doctor contracts and settlement', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    it('settles under the contract: fixed pay, the minimum\'s top-up, tax withheld, advances off; then pays in parts', async () => {
        const finance = await w.as(w.finance);
        const doctor = w.clinicianStaffId;
        expect((await finance.put('/earnings/rules', { staff_id: doctor, basis: 'none', per_action: { bond: 1 } })).status).toBe(303);
        const base = { staff_id: doctor, starts_on: '2026-09-01', fixed_monthly: 60_000_000, minimum_on: true, minimum_monthly: 90_000_000, tax_mode: 'clinic', tax_percent: 10, terms: 'سه روز در هفته' };
        expect((await finance.post('/earnings/contracts', { ...base, minimum_monthly: 0 })).status).toBe(422); // the minimum switched on needs its amount
        expect((await finance.post('/earnings/contracts', { ...base, tax_percent: 0 })).status).toBe(422); // the clinic withholds at some percent
        expect((await (await w.as(w.otherOwner)).post('/earnings/contracts', base)).status).toBe(404); // another clinic's doctor
        expect((await (await w.as(w.reception)).post('/earnings/contracts', base)).status).toBe(403);
        const created = await finance.post('/earnings/contracts', base);
        expect(created.status).toBe(200);
        const contract = created.body.id as number;
        expect((await finance.post('/earnings/contracts', { ...base, starts_on: '2026-10-01' })).status).toBe(422); // overlaps the open-ended term

        expect((await finance.post('/earnings/advances', { staff_id: doctor, kind: 'advance', amount: 5_000_000, given_on: '2026-09-05' })).status).toBe(422); // money given needs its method
        expect((await finance.post('/earnings/advances', { staff_id: doctor, kind: 'advance', amount: 5_000_000, given_on: '2026-09-05', method: 'bank' })).status).toBe(303);
        expect((await finance.post('/earnings/advances', { staff_id: doctor, kind: 'charge', amount: 2_000_000, given_on: '2026-09-10', note: 'اجارهٔ یونیت' })).status).toBe(303);

        expect((await finance.post('/earnings/settlements', { staff_id: doctor, from: '2026-09-01', to: '2026-09-30' })).status).toBe(303);
        const s = await db().selectFrom('earning_settlements').selectAll().where('staff_id', '=', doctor).orderBy('id', 'desc').executeTakeFirstOrThrow();
        expect(s).toMatchObject({ contract_id: contract, amount: 0, fixed: 60_000_000, top_up: 30_000_000, tax_mode: 'clinic', tax: 9_000_000, deductions: 7_000_000, net: 74_000_000 });

        // A term a settlement used keeps its money terms; it can still end, not before the last day settled.
        expect((await finance.put(`/earnings/contracts/${contract}`, { ...base, fixed_monthly: 1 })).status).toBe(422);
        expect((await finance.put(`/earnings/contracts/${contract}`, { ...base, ends_on: '2026-09-15' })).status).toBe(422);
        expect((await finance.put(`/earnings/contracts/${contract}`, { ...base, ends_on: '2026-10-31', terms: 'دو روز در هفته' })).status).toBe(200);
        const advance = (await db().selectFrom('doctor_advances').select('id').where('staff_id', '=', doctor).where('kind', '=', 'advance').executeTakeFirstOrThrow()).id;
        expect((await finance.post(`/earnings/advances/${advance}/void`, {})).status).toBe(422);

        // Payments: in parts, never beyond the net.
        expect((await finance.post(`/earnings/settlements/${s.id}/payments`, { amount: 50_000_000, method: 'bank', paid_on: localDate() })).status).toBe(303);
        expect((await finance.post(`/earnings/settlements/${s.id}/payments`, { amount: 30_000_000, method: 'cash', paid_on: localDate() })).status).toBe(422);
        expect((await finance.post(`/earnings/settlements/${s.id}/payments`, { amount: 24_000_000, method: 'cash', paid_on: localDate() })).status).toBe(303);
        const page = await finance.page(`/earnings/settlements/${s.id}`);
        expect(page.body.props.statement).toMatchObject({ share: 0, fixed: 60_000_000, top_up: 30_000_000, tax: 9_000_000, net: 74_000_000, paid: 74_000_000, left: 0 });
        expect(page.body.props.statement.repaid.map((r: { label: string; amount: number }) => [r.label, r.amount])).toEqual([['علی‌الحساب', 5_000_000], ['کسر هزینه', 2_000_000]]);

        // The doctor reads their own statement; nobody else without finance.
        expect((await (await w.as(w.owner)).page(`/earnings/mine/settlements/${s.id}`)).body.props.manage).toBe(false);
        expect((await (await w.as(w.reception)).page(`/earnings/mine/settlements/${s.id}`)).status).toBe(403);
        expect((await (await w.as(w.otherOwner)).page(`/earnings/mine/settlements/${s.id}`)).status).toBe(404);

        // The board carries the contract and nothing owed any more.
        const board = await finance.page('/earnings');
        expect(board.body.props.panel.contracts[0]).toMatchObject({ id: contract, minimum_monthly: 90_000_000, tax_mode: 'clinic', tax_percent: 10, ends_on: '2026-10-31' });
        expect(board.body.props.panel.advances).toEqual([]);

        // The export: the fee voucher in its parts, the advance, the charge and both payments; every line balanced.
        const lines = (await journal(w.clinicId, '2026-01-01', localDate())).filter((l) => /سهم|علی‌الحساب|کسر هزینه/.test(l.description));
        const sum = (account: string, f: (l: { debit: number; credit: number }) => number) => lines.filter((l) => l.account === `«${account}»`).reduce((n, l) => n + f(l), 0);
        expect(lines.reduce((n, l) => n + l.debit, 0)).toBe(lines.reduce((n, l) => n + l.credit, 0));
        expect(sum('هزینهٔ سهم پزشکان', (l) => l.debit)).toBe(90_000_000);
        expect(sum('مالیات تکلیفی پرداختنی پزشکان', (l) => l.credit)).toBe(9_000_000);
        expect(sum('علی‌الحساب پزشکان', (l) => l.debit - l.credit)).toBe(0);
        expect(sum('سهم پرداختنی پزشکان', (l) => l.debit - l.credit)).toBe(0);
        expect(sum('درآمد هزینه‌های کسرشده از پزشکان', (l) => l.credit)).toBe(2_000_000);
    });

    it('keeps the signed contract\'s file for finance only', async () => {
        const finance = await w.as(w.finance);
        const contract = (await db().selectFrom('doctor_contracts').select('id').where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        expect((await finance.json(`/earnings/contracts/${contract}/file`)).status).toBe(404);
        const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
        expect((await finance.raw(`/earnings/contracts/${contract}/file`, pdf, 'application/pdf')).status).toBe(200);
        const file = await finance.json(`/earnings/contracts/${contract}/file`);
        expect(file.status).toBe(200);
        expect((await (await w.as(w.reception)).json(`/earnings/contracts/${contract}/file`)).status).toBe(403);
    });
});
