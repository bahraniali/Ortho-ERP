# 0073 — The patient's ledger: append-only rows, the balance is their sum

- Date: 2026-10-30 (phase 4.1 «مالی و حسابداری درمان»)
- Status: accepted. When a visit fee is charged, and how old records are carried over, were decided by
  the development team under the owner's go 2026-10-30, and are to review.

## Context
Until now the clinic knew only payments (money received) and installment plans. Nothing said what a
patient owes overall, and there was no place for a discount, a refund or a fee written off. The
owner's finance design (2026-10-27) asks for an append-only patient ledger (charge, discount,
penalty, forgiveness, payment, refund) under every later finance step: receipts, contracts,
installments, the booking lock, penalties and the doctor's earnings. The phase's gate: each
account's balance equals the sum of its rows, and a retry never makes a duplicate payment.

## Decision
- One table, `patient_ledger` (migration 0056), with one row per change. `amount` is positive whole
  rials; `effect` is the signed change (+ the patient owes more). The balance is `SUM(effect)`.
  Rows are never updated or deleted; a test fails if code ever does.
- Kinds: `charge`, `penalty`, `refund` raise what is owed; `discount`, `forgiveness`, `payment` lower
  it; `reversal` undoes one earlier row (at most once, `reverses_id` unique).
- Rows written by the system carry a `ref` unique per clinic, so writing the same thing twice adds
  nothing:
  - a payment as it becomes `paid` (desk, card transfer approved by finance, gateway, installment):
    `payment:<id>`;
  - an installment plan's total when it is agreed: `plan:<id>`; what was left unpaid when it is
    cancelled, forgiven: `plan:<id>:cancelled`;
  - a visit's fee when the visit is done: `appointment:<id>`. Money paid before the visit is a
    credit until then, so a cancelled paid visit leaves a credit to refund or keep, never a debt.
- The payments table stays the record of money received. A payment is never reversed in the
  ledger; money given back is a `refund` row.
- Finance writes rows by hand (charge, discount, forgiveness, refund, penalty) and reverses them,
  always with a reason, under the new permission `payments.adjust` (finance and owner by default;
  any clinic can give it to others, decisions/0045). Audit `ledger.adjusted`, `ledger.reversed`.
- The «مالی» tab shows the ledger to whoever has `payments.record`: «بدهکار / بستانکار / تسویه», each
  row with the balance after it.
- Carried over: every paid payment, every plan's total (and a cancelled plan's unpaid rest as
  forgiven), and the fee of each completed visit that has a paid payment. Completed visits with no
  payment in the system are not charged, because desk payments were not always recorded before and
  the ledger must not invent debts.

## Consequences
- Every later finance step writes here: 4.2 receipts, 4.5 installments, 4.6 the booking lock reads
  the balance, 4.8 penalties and rewards, 4.9 the doctor's earnings.
- A visit type whose fee changes later does not change visits already charged.
- No general ledger: accounting software gets an export (4.7).
