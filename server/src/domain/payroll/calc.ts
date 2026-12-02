/**
 * The payslip's arithmetic (decisions/0337): a colleague's contract, the year's legal rates and the month from
 * «حضور و غیاب» in; every earning and deduction line out. Pure: no database, no clock.
 * Rules it guarantees:
 * - a monthly contract pays on a 30-day month, as Iranian payroll counts it: each absent day takes 1/30 of the base,
 *   the housing, groceries and child allowance off; an hourly contract pays the worked hours;
 * - overtime is paid at the base's hourly rate (a monthly base divided by the clinic's month hours, 220 by default)
 *   times the overtime factor (1.4 by the labour law);
 * - insurance is taken on everything but the child allowance (it is not part of the insurance base); tax is taken
 *   by the clinic's monthly brackets on the pay less 2/7 of the worker's insurance share (exempt by the tax law);
 * - the year-end items come with Esfand's payslip, in proportion to the months worked that year: «عیدی و پاداش» is
 *   `eidi_days` of the monthly pay (60 by the labour law), never above the clinic's cap; «سنوات» is `sanavat_days` of
 *   it (30 by the law). Neither is insured; «سنوات» is tax-free, and «عیدی» is taxed by the brackets only above the
 *   tax-free part the clinic set (none set: untaxed);
 * - advances and loans come off last and never take the net below zero; what is left waits for the next month.
 * Never: round anywhere but each line (rials, whole numbers), or invent a rate the clinic did not set (no brackets,
 * no tax; no child allowance set, none paid).
 */

/** A colleague's contract; amounts in rials. */
export interface Contract { pay_kind: 'monthly' | 'hourly'; base: number; housing: number; groceries: number; other_allowance: number; children: number; insured: boolean }

/** A monthly tax bracket: `pct` on the part of the taxable pay up to `up_to` (null: the rest). */
export interface TaxBracket { up_to: number | null; pct: number }

/** The year's legal rates the clinic keeps. */
export interface Rates { child_allowance: number; worker_insurance_pm: number; employer_insurance_pm: number; overtime_factor_pc: number; month_hours: number; tax_brackets: TaxBracket[]; eidi_days: number; eidi_cap: number | null; eidi_tax_free: number | null; sanavat_days: number }

/** The month's attendance the payslip uses; null when the clinic does not keep attendance (a full month, no overtime). */
export interface Work { worked_min: number; overtime_min: number; absent_days: number }

/** An advance or loan instalment due this month. */
export interface Due { advance_id: number; label: string; amount: number }

/** One line of a payslip. */
export interface Line { key: string; label: string; kind: 'earning' | 'deduction'; amount: number }

/** The year-end payslip's share of the year: the months worked out of 12. */
export interface YearEnd { months: number }

/** The computed payslip. */
export interface Slip { lines: Line[]; gross: number; deductions: number; net: number; employer_insurance: number; repaid: Array<{ advance_id: number; amount: number }> }

/** The days of a payroll month. */
const MONTH_DAYS = 30;

/** Progressive tax on a month's taxable pay. */
export function taxOn(taxable: number, brackets: TaxBracket[]): number {
    let tax = 0;
    let floor = 0;
    for (const b of [...brackets].sort((a, c) => (a.up_to ?? Infinity) - (c.up_to ?? Infinity))) {
        const top = b.up_to ?? Infinity;
        if (taxable > floor) tax += ((Math.min(taxable, top) - floor) * b.pct) / 100;
        floor = top;
    }
    return Math.round(tax);
}

/** The payslip for a contract, the rates, the month's work and the instalments due. */
export function computeSlip(contract: Contract, rates: Rates, work: Work | null, dues: Due[] = [], yearEnd: YearEnd | null = null): Slip {
    const factor = rates.overtime_factor_pc / 100;
    const overtimeMin = work?.overtime_min ?? 0;
    const paidShare = contract.pay_kind === 'monthly' ? Math.max(0, MONTH_DAYS - (work?.absent_days ?? 0)) / MONTH_DAYS : 1;
    const hourly = contract.pay_kind === 'monthly' ? contract.base / Math.max(1, rates.month_hours) : contract.base;
    const earn = (key: string, label: string, amount: number): Line => ({ key, label, kind: 'earning', amount: Math.round(amount) });
    const earnings = [
        contract.pay_kind === 'monthly'
            ? earn('base', paidShare < 1 ? `حقوق پایه (${Math.round(paidShare * MONTH_DAYS)} روز)` : 'حقوق پایه', contract.base * paidShare)
            : earn('base', 'کارکرد ساعتی', (hourly * Math.max(0, (work?.worked_min ?? 0) - overtimeMin)) / 60),
        earn('overtime', 'اضافه‌کار', ((hourly * overtimeMin) / 60) * factor),
        earn('housing', 'حق مسکن', contract.housing * paidShare),
        earn('groceries', 'بن خواربار', contract.groceries * paidShare),
        earn('children', 'حق اولاد', contract.children * rates.child_allowance * paidShare),
        earn('other', 'سایر مزایا', contract.other_allowance),
    ].filter((l) => l.amount > 0);
    const regular = earnings.reduce((n, l) => n + l.amount, 0);
    const insurable = regular - (earnings.find((l) => l.key === 'children')?.amount ?? 0);
    const yearly = yearEnd ? yearEndItems(contract, rates, yearEnd) : { eidi: 0, sanavat: 0 };
    if (yearly.eidi > 0) earnings.push(earn('eidi', 'عیدی و پاداش', yearly.eidi));
    if (yearly.sanavat > 0) earnings.push(earn('sanavat', 'سنوات', yearly.sanavat));
    const gross = regular + yearly.eidi + yearly.sanavat;
    const workerInsurance = contract.insured ? Math.round((insurable * rates.worker_insurance_pm) / 1000) : 0;
    const employerInsurance = contract.insured ? Math.round((insurable * rates.employer_insurance_pm) / 1000) : 0;
    const eidiTax = rates.eidi_tax_free === null ? 0 : taxOn(Math.max(0, yearly.eidi - rates.eidi_tax_free), rates.tax_brackets);
    const tax = taxOn(Math.max(0, regular - Math.round((workerInsurance * 2) / 7)), rates.tax_brackets) + eidiTax;
    const fixed: Line[] = [
        { key: 'insurance', label: 'حق بیمهٔ سهم کارمند', kind: 'deduction' as const, amount: workerInsurance },
        { key: 'tax', label: 'مالیات حقوق', kind: 'deduction' as const, amount: tax },
    ].filter((l) => l.amount > 0);
    let room = gross - workerInsurance - tax;
    const repaid: Slip['repaid'] = [];
    const repayLines: Line[] = [];
    for (const d of dues) {
        const amount = Math.max(0, Math.min(d.amount, room));
        if (!amount) continue;
        room -= amount;
        repaid.push({ advance_id: d.advance_id, amount });
        repayLines.push({ key: `advance:${d.advance_id}`, label: d.label, kind: 'deduction', amount });
    }
    const lines = [...earnings, ...fixed, ...repayLines];
    const deductions = gross - room;
    return { lines, gross, deductions, net: room, employer_insurance: employerInsurance, repaid };
}

/** «عیدی و پاداش» and «سنوات» for the months worked this year, on the monthly pay (an hourly rate × the month's hours). */
export function yearEndItems(contract: Contract, rates: Rates, yearEnd: YearEnd): { eidi: number; sanavat: number } {
    const share = Math.min(12, Math.max(0, yearEnd.months)) / 12;
    const monthly = contract.pay_kind === 'monthly' ? contract.base : contract.base * rates.month_hours;
    const daily = monthly / MONTH_DAYS;
    const eidi = daily * rates.eidi_days * share;
    return { eidi: Math.round(rates.eidi_cap === null ? eidi : Math.min(eidi, rates.eidi_cap * share)), sanavat: Math.round(daily * rates.sanavat_days * share) };
}
