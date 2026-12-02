# 0273 «اقدام بعدی» on the patient's record, and ledger rows in the timeline

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08. Design: «طراحی یکپارچگی ماژول‌ها», phase 3.

## Decision
- **«اقدام بعدی».** One line at the top of the patient's record (above «کار باز این بیمار») names the single
  open task the viewer should do next for this patient (`domain/patients/nextAction.ts`). Candidates: the
  clinic's open tasks about the patient (`tasks.patient_id`, or the lead the patient came from) that the viewer
  works (`canWork`), so a finance task is never offered to reception. Priority, in tiers: 1) overdue (marked late
  or past its due time), 2) due today (Tehran date), 3) money or booking a treatment stage waits for before it
  starts (category `collection`, a finance role's task, or a stage's `stage:<sid>:book` task), 4) the rest; within
  a tier the earliest due first, undated last, then the oldest. «انجام» opens the task's action (`actionLink`; a
  human stage's own task opens the record, where the stage's outcome is picked, decisions/0267). «چرا؟» shows the
  tier's reason and the task's source (a rule's name through `ruleReasons`, else the source label). Nothing is
  shown without `tasks.view`.
- **Ledger rows in the timeline.** The timeline adds the patient's ledger rows other than payments (charge,
  reversal, discount, forgiveness, refund, penalty), each with its treatment and, for a row with one, «فاکتور N»
  in Persian digits (`invoiceNumbers`). They are shown only with `payments.record`, the right the timeline
  already uses for payments. Payment rows are left out: the payments themselves are already there.

## Why
- The record listed all open work but did not say what to do first; one line with a fixed, explainable order
  lets the desk act without reading the whole bar, and «چرا؟» keeps the choice checkable.
- Ranking is a pure function so the order is unit tested and can change in one place.
- Money that changed the balance without a payment (a charge, a discount, a reversal) was only visible on the
  «مالی» tab; in the timeline it sits beside the visits and stages it came from, under the same right.
