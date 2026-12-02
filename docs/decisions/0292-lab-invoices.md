# 0292 A dental lab's invoices

- Date: 2026-11-09 (the work on «یکپارچه کردن تنظیمات درمان», phase 6 of the owner's "one treatment page" plan)
- Status: accepted. The owner decided the shape in the Persian chat on 2026-11-09. Builds on 0203 (lab jobs,
  `lab_ledger`, «حساب لابراتوارها») and 0290 (a treatment's lab works).

## Why
- A lab sends an invoice that must be settled. It is part of the clinic's debts and costs.
- Until now the debt came from the price list only, and nothing reconciled the lab's real bill with it.

## Decision
- **Recording an invoice.** In one lab's account, «ثبت صورت‌حساب» (`labwork.pay`) takes:
  - the number (once per lab), the date, the amount, an optional due day and a note;
  - the invoice's photo or PDF, sealed like every clinic file (`storeLabInvoiceFile`, folder `lab-invoices`).
    It is served only through `labwork.invoices.file.show`, never statically;
  - the jobs it covers. The form lists the lab's jobs that came back and are on no invoice yet, to tick.
- **What is owed.** The invoice's amount becomes what is owed for its jobs:
  - each job's part is the amount typed for it; if none is typed, the invoice is split by the jobs'
    price-list figures (`allocate`, the last job takes the rounding);
  - the form shows each job's difference from the price list and the total difference before saving;
  - each job whose part differs gets one new ledger row, kind `adjust`, with `invoice_id` and the signed
    difference. Old rows are never changed (migration 0230: `lab_invoices`, `lab_invoice_jobs`,
    `lab_ledger.invoice_id`).
- **Lab cost in earnings and «سود هر درمان».** Both read `cost` + `adjust` (`LAB_COST_KINDS` in accounts.ts),
  so the lab cost follows the invoice wherever there is one.
- **Settled doctor periods do not change.** The `adjust` row is dated when the invoice is recorded. A doctor's
  period is settled only up to yesterday (`settleEarnings`), so the correction always lands in an open period.
  It never changes a settlement or a past board. The doctor's share is corrected in the period the invoice
  arrives, not in the period the work came back.
- **Payments.** A payment may name one of the lab's invoices (`invoice_id`).
  - An invoice is «تسویه‌شده» once its payments reach its amount, «بخشی» before that, else «تسویه‌نشده».
  - It is overdue when unsettled after its due day.
  - «حساب لابراتوارها» lists every lab's overdue invoices on top. A payment without an invoice stays a payment
    on account, as before.
- **On each job.** The job page and every job row (`JobLine`: the list, the patient page) show the amount (the
  invoice's part, else the cost), the invoice number and its status (`LabJobView.billing`).
- **Audit.** `lab_invoice.recorded`, `lab_invoice.file`, and `lab.paid` now with the invoice.
- **Accounting export.** It exports only the patient ledger and the insurers' side today; lab costs and
  payments are not in it. So invoices and adjustments are not either. The export of the clinic's debts to labs
  waits for the clinic-wide expenses the owner may ask for.

## Out of scope
- A clinic-wide expenses page, the unified lab board, tasks, the generated order form.

## Decided by the development team under the owner's go 2026-11-09; to review
- The screens say «صورت‌حساب»: the owner's word list (decisions/0281) retires «فاکتور».
- Only jobs that came back can go on an invoice. Their price-list cost is already owed, so the invoice only
  corrects it. A job invoiced before its return would be owed twice when the work later comes back.
- An invoice needs at least one job. Either every job has its own amount (adding up to the invoice) or none
  has, and then the split is by price.
- An invoice cannot be edited or voided once recorded. A mistake needs a later decision (a reversing record).
- Paying more than an invoice's remainder is allowed, as it is for a lab's balance (0203). The invoice is then
  «تسویه‌شده» and the extra is the lab's credit.
- The correction counts for the doctor on the day the invoice is recorded (see above), not on the day the
  work came back.
