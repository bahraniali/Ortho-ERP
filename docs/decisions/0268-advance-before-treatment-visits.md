# 0268 Payment facts and the advance before treatment visits

- Date: 2026-11-08
- Status: accepted. The policy, at clinic and service level and off by default, is the owner's decision 2026-11-08.
  Design: «طراحی یکپارچگی ماژول‌ها», phase 2.

## Decision
Two facts any condition may test, read from the treatment's newest plan that is not cancelled (`paymentFacts` in
`bpms/facts.ts`): `payment:advance_paid` (the first installment paid in full; true when the treatment has no plan)
and `payment:overdue_days`. The policy `treatment.advance_required` (on/off) adds «پیش‌پرداخت درمان» as a blocking
prerequisite, overridable as a payment rule, to every appointment stage of the treatment, when booking and when
completing (`bpms/advance.ts`). The graph is not changed, so switching the policy needs no new process version. When
the advance is paid (`payment.received`), reception gets one booking task per open appointment stage without a visit,
`stage:<sid>:book`, closed when that visit is booked or the stage ends.
