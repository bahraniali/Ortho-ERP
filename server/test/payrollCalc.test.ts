import { describe, expect, it } from 'vitest';
import { computeSlip, taxOn, yearEndItems, type Contract, type Rates } from '../src/domain/payroll/calc.js';

/** The payslip's arithmetic (decisions/0337): a 30-day month, overtime ×1.4, insurance without the child allowance. */
describe('payslip arithmetic', () => {
    const rates: Rates = { child_allowance: 1_000_000, worker_insurance_pm: 70, employer_insurance_pm: 230, overtime_factor_pc: 140, month_hours: 220, tax_brackets: [{ up_to: 100_000_000, pct: 0 }, { up_to: 150_000_000, pct: 10 }, { up_to: null, pct: 15 }], eidi_days: 60, eidi_cap: null, eidi_tax_free: null, sanavat_days: 30 };
    const monthly: Contract = { pay_kind: 'monthly', base: 110_000_000, housing: 9_000_000, groceries: 22_000_000, other_allowance: 0, children: 2, insured: true };

    it('taxes by brackets, only above the free part', () => {
        expect(taxOn(90_000_000, rates.tax_brackets)).toBe(0);
        expect(taxOn(120_000_000, rates.tax_brackets)).toBe(2_000_000);
        expect(taxOn(200_000_000, rates.tax_brackets)).toBe(5_000_000 + 7_500_000);
        expect(taxOn(500_000_000, [])).toBe(0);
    });

    it('pays a full month with overtime; insurance leaves out the child allowance; tax after 2/7 of the insurance', () => {
        const slip = computeSlip(monthly, rates, { worked_min: 200 * 60, overtime_min: 10 * 60, absent_days: 0 });
        const line = (k: string) => slip.lines.find((l) => l.key === k)?.amount;
        expect(line('base')).toBe(110_000_000);
        expect(line('overtime')).toBe(7_000_000); // 110M / 220 = 500k an hour × 10 h × 1.4
        expect(line('children')).toBe(2_000_000);
        expect(slip.gross).toBe(110_000_000 + 7_000_000 + 9_000_000 + 22_000_000 + 2_000_000);
        expect(line('insurance')).toBe(Math.round(148_000_000 * 0.07));
        expect(slip.employer_insurance).toBe(Math.round(148_000_000 * 0.23));
        const taxable = slip.gross - Math.round((line('insurance')! * 2) / 7);
        expect(line('tax')).toBe(taxOn(taxable, rates.tax_brackets));
        expect(slip.net).toBe(slip.gross - line('insurance')! - line('tax')!);
    });

    it('takes 1/30 off for each absent day, and nothing for overtime without attendance', () => {
        const slip = computeSlip(monthly, rates, { worked_min: 0, overtime_min: 0, absent_days: 3 });
        expect(slip.lines.find((l) => l.key === 'base')).toMatchObject({ label: 'حقوق پایه (27 روز)', amount: 99_000_000 });
        expect(slip.lines.find((l) => l.key === 'housing')!.amount).toBe(8_100_000);
        expect(computeSlip(monthly, rates, null).lines.find((l) => l.key === 'overtime')).toBeUndefined();
    });

    it('pays an hourly contract its hours, overtime at the factor, uninsured when the contract says so', () => {
        const slip = computeSlip({ pay_kind: 'hourly', base: 600_000, housing: 0, groceries: 0, other_allowance: 0, children: 0, insured: false }, rates, { worked_min: 100 * 60, overtime_min: 10 * 60, absent_days: 2 });
        expect(slip.lines.map((l) => [l.key, l.amount])).toEqual([['base', 54_000_000], ['overtime', 8_400_000]]);
        expect(slip.employer_insurance).toBe(0);
    });

    it('takes advances last and never below a zero net; the rest waits', () => {
        const small: Contract = { ...monthly, base: 10_000_000, housing: 0, groceries: 0, children: 0, insured: false };
        const slip = computeSlip(small, { ...rates, tax_brackets: [] }, null, [{ advance_id: 1, label: 'مساعده', amount: 6_000_000 }, { advance_id: 2, label: 'قسط وام', amount: 6_000_000 }]);
        expect(slip.repaid).toEqual([{ advance_id: 1, amount: 6_000_000 }, { advance_id: 2, amount: 4_000_000 }]);
        expect(slip.net).toBe(0);
        expect(slip.deductions).toBe(10_000_000);
    });

    it('adds «عیدی» and «سنوات» to the year-end payslip by months worked, uninsured, «سنوات» untaxed', () => {
        expect(yearEndItems(monthly, rates, { months: 12 })).toEqual({ eidi: 220_000_000, sanavat: 110_000_000 });
        expect(yearEndItems(monthly, { ...rates, eidi_cap: 120_000_000 }, { months: 6 })).toEqual({ eidi: 60_000_000, sanavat: 55_000_000 });
        const plain = computeSlip(monthly, rates, null);
        const yearEnd = computeSlip(monthly, rates, null, [], { months: 12 });
        expect(yearEnd.gross - plain.gross).toBe(330_000_000);
        expect(yearEnd.lines.find((l) => l.key === 'insurance')).toEqual(plain.lines.find((l) => l.key === 'insurance'));
        expect(yearEnd.lines.find((l) => l.key === 'tax')).toEqual(plain.lines.find((l) => l.key === 'tax'));
        const taxed = computeSlip(monthly, { ...rates, eidi_tax_free: 200_000_000 }, null, [], { months: 12 });
        expect(taxed.lines.find((l) => l.key === 'tax')!.amount - plain.lines.find((l) => l.key === 'tax')!.amount).toBe(0);
        const taxedMore = computeSlip(monthly, { ...rates, eidi_tax_free: 0 }, null, [], { months: 12 });
        expect(taxedMore.lines.find((l) => l.key === 'tax')!.amount - plain.lines.find((l) => l.key === 'tax')!.amount).toBe(taxOn(220_000_000, rates.tax_brackets));
    });
});
