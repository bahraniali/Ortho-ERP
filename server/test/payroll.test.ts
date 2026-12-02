import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { monthReport } from '../src/domain/attendance/report.js';
import { journal } from '../src/domain/payments/accountingExport.js';
import { localDate } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/** «حقوق و دستمزد» (decisions/0337): rates, contracts, advances, the month's payslips, payment and the export. */
describe('payroll', () => {
    let w: World;
    const staffOf = async (p: Person) => (await db().selectFrom('staff').select('id').where('user_id', '=', p.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    beforeAll(async () => {
        w = await World.build();
    });

    it('computes a month from the contract, takes advances and loans back, and goes final, paid and into the export', async () => {
        const desk = await w.as(w.reception);
        const finance = await w.as(w.finance);
        const staff = await staffOf(w.reception);
        expect((await desk.page('/payroll')).status).toBe(403);
        expect((await desk.put('/settings/payroll', {})).status).toBe(403);

        const rates = { child_allowance: 1_000_000, worker_insurance_pm: 70, employer_insurance_pm: 230, overtime_factor_pc: 140, month_hours: 220, tax_brackets: [] as unknown[], eidi_days: 60, eidi_cap: '', eidi_tax_free: '', sanavat_days: 30 };
        expect((await finance.put('/settings/payroll', { ...rates, overtime_factor_pc: 90 })).status).toBe(422);
        expect((await finance.put('/settings/payroll', { ...rates, tax_brackets: [{ up_to: '', pct: 10 }, { up_to: '', pct: 20 }] })).status).toBe(422);
        expect((await finance.put('/settings/payroll', rates)).status).toBe(303);

        const contract = { staff_id: staff, pay_kind: 'monthly', base: 90_000_000, housing: 9_000_000, groceries: 0, other_allowance: 0, children: 1, insured: true };
        expect((await finance.put('/payroll/contracts', { ...contract, base: 0 })).status).toBe(422);
        expect((await (await w.as(w.otherOwner)).put('/payroll/contracts', contract)).status).toBe(404);
        expect((await finance.put('/payroll/contracts', contract)).status).toBe(303);
        expect((await finance.post('/payroll/advances', { staff_id: staff, kind: 'advance', amount: 5_000_000, given_on: '2026-01-10', method: 'cash' })).status).toBe(303);
        expect((await finance.post('/payroll/advances', { staff_id: staff, kind: 'loan', amount: 12_000_000, installments: 3, given_on: '2026-01-10', method: 'bank' })).status).toBe(303);

        expect((await finance.post('/payroll/compute', { month: '1499-01' })).status).toBe(422);
        expect((await finance.post('/payroll/compute', { month: '1404-10' })).status).toBe(303);
        const row = ((await finance.page('/payroll?month=1404-10')).body.props.board as Array<{ staff_id: number; slip: { id: number; gross: number; net: number; status: string } | null }>).find((r) => r.staff_id === staff)!;
        const insurance = Math.round(99_000_000 * 0.07);
        expect(row.slip).toMatchObject({ status: 'draft', gross: 100_000_000, net: 100_000_000 - insurance - 5_000_000 - 4_000_000 });
        const slipId = row.slip!.id;

        expect((await desk.page('/payroll/mine')).body.props.slips).toEqual([]);
        expect((await desk.page(`/payroll/mine/${slipId}`)).status).toBe(404);
        expect((await finance.post(`/payroll/payslips/${slipId}/move`, { to: 'paid', method: 'cash' })).status).toBe(422);
        expect((await finance.post(`/payroll/payslips/${slipId}/move`, { to: 'final' })).status).toBe(303);
        await finance.post('/payroll/compute', { month: '1404-10' });
        expect((await db().selectFrom('payslips').select('net').where('id', '=', slipId).executeTakeFirstOrThrow()).net).toBe(row.slip!.net);
        const advance = (await db().selectFrom('payroll_advances').select('id').where('staff_id', '=', staff).where('kind', '=', 'advance').executeTakeFirstOrThrow()).id;
        expect((await finance.post(`/payroll/advances/${advance}/void`, {})).status).toBe(422);
        expect((await finance.post(`/payroll/payslips/${slipId}/move`, { to: 'paid' })).status).toBe(422);
        expect((await finance.post(`/payroll/payslips/${slipId}/move`, { to: 'paid', method: 'bank' })).status).toBe(303);
        expect((await finance.post(`/payroll/payslips/${slipId}/move`, { to: 'draft' })).status).toBe(422);

        expect((await desk.page('/payroll/mine')).body.props.slips).toHaveLength(1);
        const mine = await desk.page(`/payroll/mine/${slipId}`);
        expect(mine.body.props.slip).toMatchObject({ status: 'paid', net: row.slip!.net });
        expect(mine.body.props.manage).toBe(false);
        expect((await (await w.as(w.assistant)).page(`/payroll/mine/${slipId}`)).status).toBe(404);

        // The export: the salary voucher, the employer's share, the payment and both advances; every line balanced.
        const lines = await journal(w.clinicId, '2026-01-01', localDate());
        const ours = lines.filter((l) => /حقوق|بیمهٔ سهم کارفرما|مساعده|وام/.test(l.description));
        expect(ours.reduce((n, l) => n + l.debit, 0)).toBe(ours.reduce((n, l) => n + l.credit, 0));
        expect(ours.filter((l) => l.account === '«هزینهٔ حقوق و دستمزد»').reduce((n, l) => n + l.debit, 0)).toBe(100_000_000);
        expect(ours.filter((l) => l.account === '«هزینهٔ بیمهٔ سهم کارفرما»').reduce((n, l) => n + l.debit, 0)).toBe(Math.round(99_000_000 * 0.23));
        expect(ours.filter((l) => l.account === '«مساعده و وام کارکنان»').reduce((n, l) => n + l.debit - l.credit, 0)).toBe(17_000_000 - 9_000_000);
        expect(ours.filter((l) => l.account === '«حقوق پرداختنی»').reduce((n, l) => n + l.debit - l.credit, 0)).toBe(0);
    });

    it('takes the next instalment only, and absent days off when the clinic keeps attendance', async () => {
        const finance = await w.as(w.finance);
        const staff = await staffOf(w.reception);
        expect((await (await w.as(w.owner)).put('/settings/attendance', { enabled: true, source: 'device', networks: [], grace_min: 10 })).status).toBe(303);
        await db().updateTable('attendance_settings').set({ started_on: '2026-02-17' }).where('clinic_id', '=', w.clinicId).execute();
        expect((await finance.post('/payroll/compute', { month: '1404-11' })).status).toBe(303);
        const absent = (await monthReport(w.clinicId, '1404-11', staff)).people[0]!.absent_days;
        const slip = await db().selectFrom('payslips').select(['items', 'attendance']).where('staff_id', '=', staff).where('month', '=', '1404-11').executeTakeFirstOrThrow();
        const lines = JSON.parse(slip.items) as Array<{ key: string; amount: number }>;
        expect(JSON.parse(slip.attendance)).toMatchObject({ absent_days: absent });
        expect(lines.find((l) => l.key === 'base')!.amount).toBe(Math.round((90_000_000 * (30 - absent)) / 30));
        expect(lines.filter((l) => l.key.startsWith('advance:')).map((l) => l.amount)).toEqual([4_000_000]);

        // Esfand brings «عیدی» and «سنوات» for the year's three payslips (Dey, Bahman, Esfand): 60 and 30 days × 3/12.
        await db().updateTable('attendance_settings').set({ enabled: 0 }).where('clinic_id', '=', w.clinicId).execute();
        expect((await finance.post('/payroll/compute', { month: '1404-12' })).status).toBe(303);
        const esfand = JSON.parse((await db().selectFrom('payslips').select('items').where('staff_id', '=', staff).where('month', '=', '1404-12').executeTakeFirstOrThrow()).items) as Array<{ key: string; amount: number }>;
        expect(esfand.find((l) => l.key === 'eidi')!.amount).toBe(45_000_000);
        expect(esfand.find((l) => l.key === 'sanavat')!.amount).toBe(22_500_000);
    });
});
