# 0337 Payroll from attendance

- Date: 2026-11-13 (phase 5 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»;
  built against simulators with real-device tests later, owner's go the same day)
- Status: accepted.

## Why
The plan asks for each employee's contract (base pay, hourly or monthly, allowances, overtime), the month computed
from attendance (decisions/0336), deductions (worker's insurance, tax, advances and loans), a printed payslip, the
payment recorded, the Sepidar and Hesabfa export, and the legal rates in settings; not the insurance list to Social
Security (no access).

## Decision
1. Rates in settings «نرخ‌های حقوق» (`payments.adjust`; `payroll_settings`, migration 0293): child allowance per child,
   the worker's and employer's insurance shares (7% and 23% by default, the law's), the overtime factor (1.4, the
   labour law's), the month's hours an hourly rate divides by (220) and the monthly tax brackets. Amounts the
   government sets each year start empty: no tax and no child allowance until the accountant enters them (no made-up
   numbers). The year-end items' days (60 and 30, the law's) are set there too, with «عیدی»'s cap and tax-free part.
2. Contracts (`payroll_contracts`, one per colleague): monthly or hourly base, housing, groceries, other allowances,
   children, insured or not.
3. Advances (taken back whole from the next payslip) and loans (in equal instalments), with the day and whether from
   the till or the bank (`payroll_advances`); voided only while nothing was taken back.
4. «حقوق و دستمزد» (`payroll.index`): «محاسبهٔ فیش‌های این ماه» writes a draft payslip per colleague with a contract
   (`payslips`, one per Persian month), recomputed on each run until it is made final; final can go back to draft
   until it is paid; paid is final. The arithmetic is domain/payroll/calc.ts (pure):
   - monthly: a 30-day month, each absent day (from «حضور و غیاب») takes 1/30 of the base, housing, groceries and
     child allowance; hourly: the worked hours;
   - overtime at the base's hourly rate × the factor; without attendance, a full month and no overtime;
   - insurance on everything but the child allowance; tax by the brackets on the pay less 2/7 of the worker's
     insurance; advances and loans last, never below a zero net (the rest waits for next month);
   - Esfand's payslip adds «عیدی و پاداش» (`eidi_days` of the monthly pay, 60 by the labour law, under the clinic's
     cap) and «سنوات» (`sanavat_days`, 30 by the law), both in proportion to the months of the year with a payslip;
     neither is insured, «سنوات» is untaxed and «عیدی» is taxed only above the tax-free part the clinic set (owner's
     question 2026-11-14; the detailed rules, such as «سنوات» only at a contract's end, come in a later update by
     the owner's word the same day).
5. The payslip page prints for the colleague; each colleague reads their own final and paid payslips at
   `payroll.mine` (linked from «حضور من»).
6. The accounting export (decisions/0079) gains the salary voucher on the day a payslip is made final (salary expense
   ← net / insurance / tax / advances, employer insurance expense ← insurance payable), its payment (salaries payable
   ← till or bank) and each advance given (staff advances ← till or bank); six new accounts in «کدهای حساب».
7. Audit: `payroll.rates`, `payroll.contract_saved`, `payroll.advance_given`, `payroll.advance_voided`,
   `payroll.computed`, `payroll.final`, `payroll.draft`, `payroll.paid`.
8. Tests: server/test/payrollCalc.test.ts, server/test/payroll.test.ts; browser scenario «۱۰».

## To review
Decided by the development team under the owner's go 2026-11-13; to review with the clinic's accountant:
- Absence takes allowances off pro rata, and an hourly contract's allowances are paid whole.
- Overtime is any time beyond the expected day (decisions/0336); the clinic may want approval first.
- Tax exempts 2/7 of the worker's insurance; the yearly exemption is entered as the first 0% bracket.
- The export's voucher columns are those of decisions/0079, still to check with the reference clinic's accountant.
