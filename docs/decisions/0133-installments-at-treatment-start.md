# 0133 — The installment plan is recorded when the treatment starts

- Date: 2026-11-01 (the work on «اصلاح UX اپ مطب»)
- Status: accepted. Owner's ask 2026-11-01: «می‌خوام اقساط در زمان شروع درمان ساخته بشه و قابل تنظیم برای
  هر بیمار باشه و مستقیم در مالی ثبت بشه».

## Context
After decisions/0132 a treatment kept its price, but the installment plan was typed again by hand in
«مالی», with the total copied from the offer. The service and each level already carry a default
plan (prepayment percent, count, spacing).

## Decision
- «شروع درمان» of a priced treatment shows the plan form (Components/PlanTerms.tsx, the same fields as
  «برنامهٔ اقساط تازه»), filled from the offer's plan, else the default level's or the service's
  (`planTerms`, domain/services/pricing.ts). The desk changes it for this patient: down payment,
  split, count, spacing, first due date. The total is the treatment's price (the offer's total after
  discount, else the list price) and is not edited here: a different price is an offer.
- In the same transaction as the treatment, the plan, its installments and the charge on the
  patient's account are written (`insertPlan`, payments/plans.ts), titled «<service>، <level>»;
  errors are under `plan.<field>` and nothing is started when the plan does not fit. Audit
  `plan.created` with the treatment.
- «بعداً در «مالی»» starts the treatment without a plan, as before.
- Paying all at once (count 0 or 100% up front) becomes one installment of the total.

## Consequences
- Whoever may start a treatment (`treatments.manage`) records its plan; receiving money still needs
  `payments.record`.
- Fixed with it: the plan form sent every split's field, and an amount of 0 while splitting by count
  made «برنامهٔ اقساط تازه» fail; only the chosen split's field is read now.
- Card headers wrap on a phone, so a long header (the ledger's) no longer widens the page.
