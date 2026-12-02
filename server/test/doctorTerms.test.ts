import { describe, expect, it } from 'vitest';
import { daysInTerm, settlementTerms, type ContractTerms } from '../src/domain/payments/doctorTerms.js';

/** A doctor's settlement under their contract (decisions/0339). Rials. */
describe('doctor settlement terms', () => {
    const contract = (over: Partial<ContractTerms> = {}): ContractTerms => ({ starts_on: '2026-01-01', ends_on: null, fixed_monthly: 0, minimum_monthly: null, tax_mode: 'doctor', tax_bp: 0, ...over });

    it('without a contract pays the share as it is', () => {
        expect(settlementTerms(5_000_000, null, '2026-01-01', '2026-01-30', [])).toMatchObject({ fixed: 0, top_up: 0, gross: 5_000_000, tax: 0, deductions: 0, net: 5_000_000 });
    });

    it('adds the fixed pay per 30 days of the period inside the term', () => {
        expect(daysInTerm('2025-12-17', '2026-01-15', contract())).toBe(15);
        expect(daysInTerm('2026-03-01', '2026-03-10', contract({ ends_on: '2026-02-28' }))).toBe(0);
        expect(settlementTerms(1_000_000, contract({ fixed_monthly: 60_000_000 }), '2025-12-17', '2026-01-15', [])).toMatchObject({ days: 15, fixed: 30_000_000, gross: 31_000_000 });
    });

    it('tops up to the guaranteed minimum only when it is on and the share and fixed pay fall short', () => {
        const on = contract({ fixed_monthly: 10_000_000, minimum_monthly: 100_000_000 });
        expect(settlementTerms(40_000_000, on, '2026-01-01', '2026-01-30', [])).toMatchObject({ fixed: 10_000_000, top_up: 50_000_000, gross: 100_000_000 });
        expect(settlementTerms(120_000_000, on, '2026-01-01', '2026-01-30', [])).toMatchObject({ top_up: 0, gross: 130_000_000 });
        expect(settlementTerms(40_000_000, contract(), '2026-01-01', '2026-01-30', [])).toMatchObject({ top_up: 0, gross: 40_000_000 });
    });

    it('withholds tax only when the clinic pays it, at the contract\'s percent, rounded down', () => {
        expect(settlementTerms(10_000_001, contract({ tax_mode: 'clinic', tax_bp: 1000 }), '2026-01-01', '2026-01-30', [])).toMatchObject({ tax: 1_000_000, net: 9_000_001 });
        expect(settlementTerms(10_000_000, contract({ tax_mode: 'doctor', tax_bp: 1000 }), '2026-01-01', '2026-01-30', [])).toMatchObject({ tax: 0, net: 10_000_000 });
    });

    it('takes advances and charges off oldest first, never below zero', () => {
        const t = settlementTerms(10_000_000, contract({ tax_mode: 'clinic', tax_bp: 1000 }), '2026-01-01', '2026-01-30', [{ advance_id: 1, owed: 5_000_000 }, { advance_id: 2, owed: 6_000_000 }, { advance_id: 3, owed: 1 }]);
        expect(t.repaid).toEqual([{ advance_id: 1, amount: 5_000_000 }, { advance_id: 2, amount: 4_000_000 }]);
        expect(t).toMatchObject({ tax: 1_000_000, deductions: 9_000_000, net: 0 });
    });
});
