# 0079 — Closing the till, and the ledger exported for Sepidar and Hesabfa

- Date: 2026-10-30 (phase 4.7 «مالی و حسابداری درمان»)
- Status: accepted. The development team decided these under the owner's go of 2026-10-30, and all are to review:
  - a refund is paid from the drawer;
  - one closing is made per day, not per person or till;
  - one voucher is made per day;
  - the column names of the two import layouts.

## Context
The owner (2026-10-27) decided that finance is fast payment recording, not accounting. The clinic keeps no general ledger; it closes the till and exports to the accountant's Sepidar or Hesabfa.

## Decision
- «بستن صندوق» (domain/payments/till.ts, page Payments/Till, `payments.record`):
  - The day's totals come from paid payments by method. Refunds written in the ledger that day are taken out of the expected cash.
  - The desk enters the cash it counted. Any difference needs a note.
  - Each day is closed once (unique per clinic and day, `till_closures`), and the closing is never changed.
  - Money recorded for that day after it was closed is shown as «پس از بستن». Payments after the closing are counted by id (`last_payment_id`), because clock seconds cannot tell them apart.
- Accounting export (domain/payments/accountingExport.ts, `payments.adjust`):
  - Every patient-ledger row becomes one balanced pair:
    - a charge or penalty: patients ← income;
    - a discount or forgiveness: income ← patients;
    - a payment: its method's account (cash, POS, card, gateway) ← patients;
    - a refund: patients ← cash;
    - a reversal: the pair of the row it reverses, swapped.
  - One voucher is made per day. Dates are Persian (yyyy/mm/dd) and amounts are rials.
  - The file is a CSV with a BOM, in the Sepidar or Hesabfa column layout.
  - Account codes are the clinic's own (`clinics.accounting_codes`). Until they are set, the file shows the account's name in place of the code.
  - Audited events: `till.closed`, `accounting.codes_saved`, `accounting.exported`. Migration 0060.

## Consequences
- The two layouts must be checked against the reference clinic's real import: an accountant imports one day's file once before go-live.
- Several tills or shifts per day would need a till id on the closing; that waits until a clinic asks for it.
