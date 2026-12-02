# 0043 — Money columns are BIGINT, one ceiling for every amount

- Date: 2026-10-30 (found while reconciling the alpha plan; the owner's go for phase 0 «اعتماد»
  the same day)
- Status: accepted

## Context
Payments, plans, installments and visit fees were `INT UNSIGNED` rials, which stops at
4,294,967,295 rials (about 430 million tomans). On top of that, validation capped a payment at
2 billion rials (200 million tomans) and a plan at 4 billion (400 million tomans). A full
orthodontic contract in a large clinic, or a single settlement of one, can be above both: the clinic
would refuse it, and a value past the column would be cut.

## Decision
- Migration 0039 widens `payments.amount`, `payment_plans.total`, `plan_installments.amount` and
  `appointment_types.fee` to `BIGINT UNSIGNED`. Widening is lossless; existing rows are unchanged.
- One ceiling, `MAX_AMOUNT_RIALS` = 100 billion rials (10 billion tomans), in
  server/src/domain/payments/money.ts, used by every amount check. It is a typo guard, not a
  business rule, and far below `Number.MAX_SAFE_INTEGER`, so the pool's `bigNumberStrings: false`
  still hands back exact JavaScript numbers.
- Amounts stay whole rials everywhere.
