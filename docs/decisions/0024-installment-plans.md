# 0024 — Installment plans for treatment fees

- Date: 2026-10-25 (owner's scenario, step S7 of the six-viewpoint review)
- Status: accepted

## Context
Orthodontic treatment is paid over months. Payments here were tied to visits only, so a clinic
kept its installment agreements on paper and could not see who was behind.

## Decision
- **A plan per agreement** (`payment_plans`), optionally for one of the patient's treatments: total,
  a down payment and `count` installments every 1, 2 or 3 Persian months (`plan_installments`).
  The same day of the month is kept; the 31st becomes the last day of a shorter month.
- **Rounding:** installments are whole thousands of tomans; the last one takes the rest, so the
  schedule always adds up to the total.
- **One record of money:** money taken for an installment is a row in `payments` with
  `installment_id` (no appointment). An installment's paid amount is the sum of its paid payments;
  nothing is stored twice. A payment never exceeds what is left on its installment (checked with
  the plan locked); paying it all completes the plan.
- **States** per installment: paid, partial, overdue (day passed with money left), due today,
  upcoming. Overdue installments of active plans are listed on «پرداخت‌ها».
- **Cancel, never delete:** a plan is cancelled with a reason; payments made stay.
- **Who:** `payments.record` (reception, finance, owner), in the full clinic.

## Consequences
- The patient's online payment of an installment (portal and app) builds on the same rows.
- No reminders for installments yet: the visit notices (decisions/0009) are per visit.
