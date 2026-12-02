# 0262 Numbered invoices and pre-invoices

- Date: 2026-11-08
- Status: accepted. Owner's decisions 2026-11-08 on the design's cards: a numbered invoice; pre-invoices in
  their own series; the Sepidar/Hesabfa export carries the invoice number. Design: «طراحی یکپارچگی ماژول‌ها», phase 1.

## Decision
- `patient_invoices` (migration 0212, `domain/payments/invoices.ts`). The ledger stays the only source of the
  balance (decisions/0073); an invoice is the numbered paper of one ledger row.
- Every `charge` row (plan, visit, extra service, insurer's shortfall, finance's hand-written charge) gets an
  invoice in series `invoice` in the same transaction. Numbers are gap-free per clinic and series, taken under
  the clinic row's lock like file numbers. Rows from before this release get no number.
- An invoice never changes: reversing an invoiced charge issues a numbered `correction` that names the invoice
  (`corrects_id`) and carries the reversal row.
- Series `pre`: one pre-invoice per offer open to the patient (on creation, or on approval of its discount)
  and per plan waiting for its contract. An offer that still leaves several levels to choose has no single price
  and gets none (decided by the development team under the owner's go 2026-11-08; to review).
- The accounting export puts «فاکتور N» right after each line's label; pre-invoices are never exported. The
  patient's ledger shows the number on its row.
- Discounts, forgiveness, penalties and refunds get no invoice.
