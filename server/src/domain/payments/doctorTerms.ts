/**
 * The arithmetic of a doctor's settlement under their contract (decisions/0339): from the share the earning rules gave,
 * the contract's fixed pay, the guaranteed minimum's top-up, the tax the clinic withholds, and the advances and
 * charges taken off, to the net. Pure: no database, no clock.
 * Rules it guarantees:
 * - monthly amounts count per 30 days of the period inside the contract, as payroll counts a month (decisions/0337);
 * - the minimum (off unless set) compares with share + fixed pay together: "X or the share, whichever is more";
 * - tax is withheld only when the contract says the clinic withholds it, at the clinic's own percent (no legal rate in
 *   the code, owner's rule); when the doctor pays their own tax nothing is withheld;
 * - advances and charges come off oldest first and never take the net below zero; the rest waits for the next one.
 * Never: round a rial in the doctor's disfavour except the withheld tax (rounded down, as the share is).
 */
import { daysBetween, type IsoDate } from '../../lib/time.js';

/** Who pays the tax on a doctor's pay: the doctor themselves, or the clinic, withholding it from the settlement. */
export const TAX_MODES = { doctor: 'بر عهدهٔ پزشک', clinic: 'مطب کم می‌کند' } as const;
export type TaxMode = keyof typeof TAX_MODES;

/** The money terms of a contract term the settlement reads. */
export interface ContractTerms { starts_on: IsoDate; ends_on: IsoDate | null; fixed_monthly: number; minimum_monthly: number | null; tax_mode: TaxMode; tax_bp: number }

/** An advance or charge still owed, oldest first. */
export interface DoctorDue { advance_id: number; owed: number }

/** A settlement's parts on top of the share. */
export interface SettlementTerms { days: number; fixed: number; top_up: number; gross: number; tax: number; deductions: number; repaid: Array<{ advance_id: number; amount: number }>; net: number }

/** Days of [from, to] inside the contract's term, both ends counted. */
export function daysInTerm(from: IsoDate, to: IsoDate, c: Pick<ContractTerms, 'starts_on' | 'ends_on'>): number {
    const start = from > c.starts_on ? from : c.starts_on;
    const end = c.ends_on && c.ends_on < to ? c.ends_on : to;
    return end < start ? 0 : daysBetween(start, end) + 1;
}

/** A monthly amount for `days` days of 30-day months. */
const perDays = (monthly: number, days: number) => Math.round((monthly * days) / 30);

/**
 * The settlement's parts for `share` (the earning rules' total) over [from, to] under `contract` (null: no contract,
 * the share is the gross and nothing is withheld), taking `dues` off.
 */
export function settlementTerms(share: number, contract: ContractTerms | null, from: IsoDate, to: IsoDate, dues: DoctorDue[]): SettlementTerms {
    const days = contract ? daysInTerm(from, to, contract) : 0;
    const fixed = contract ? perDays(contract.fixed_monthly, days) : 0;
    const minimum = contract?.minimum_monthly != null ? perDays(contract.minimum_monthly, days) : null;
    const top_up = minimum === null ? 0 : Math.max(0, minimum - share - fixed);
    const gross = share + fixed + top_up;
    const tax = contract?.tax_mode === 'clinic' ? Math.floor((Math.max(0, gross) * contract.tax_bp) / 10_000) : 0;
    let left = Math.max(0, gross - tax);
    const repaid: SettlementTerms['repaid'] = [];
    for (const d of dues) {
        const amount = Math.min(d.owed, left);
        if (amount <= 0) break;
        repaid.push({ advance_id: d.advance_id, amount });
        left -= amount;
    }
    const deductions = repaid.reduce((sum, r) => sum + r.amount, 0);
    return { days, fixed, top_up, gross, tax, deductions, repaid, net: gross - tax - deductions };
}
