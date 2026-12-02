# 0077 — Installments by count, amount or percent; one sum for several

- Date: 2026-10-30 (phase 4.5 «مالی و حسابداری درمان»)
- Status: accepted. Filling the oldest installment first, and leaving the patient app at one
  installment per online payment, were decided by the development team under the owner's go 2026-10-30,
  and are to review.

## Context
The phasing doc (owner's go 2026-10-30): installments by count, amount or percent; pay one, several
or all. Plans (decisions/0024) only split the rest evenly by count, and each payment named one
installment.

## Decision
- The down payment is an amount or `down_percent` of the total (rounded down to 10 000 rials).
- The rest is split by `split`: `count` (even, as before), `amount` (a fixed amount each) or `percent`
  (a percent of the rest each); amount and percent give the count; the last installment takes what
  is left; at most 60 installments (`splitRest` in payments/plans.ts).
- «پرداخت چند قسط یا همه» (`plans.pay`, `payPlan` in payments/receive.ts): one sum spread over the
  chosen installments (none chosen: all with something left), oldest first. One payment row per
  installment, so an installment's paid amount stays the sum of its payments and the ledger gets one
  payment row each; they share the method and tracking code. The form's `request_key` sits on the
  first row: a retry returns it and makes nothing.

## Consequences
- The patient app still pays one installment per gateway payment; paying several online needs a
  payment row that names several installments, left until the owner asks for it.
