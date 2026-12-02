# 0155 — Ready-made recurring tasks for an orthodontic clinic

- Date: 2026-11-01 (the work on «ساخت مدیریت کارها (فاز ۳)»)
- Status: accepted. Phase 3.6 of the new phasing,
  owner's go 2026-11-01 «شروع کن». The list and its dates were decided by the development team under
  the owner's go 2026-11-01; to review.

## Context
The phase is done when closing the till, the stock count and device service come up on time in
«امروز من» without anyone writing them. A new clinic should not have to write sixteen series by hand.

## Decision
- domain/tasks/recipes.ts lists 16 ready-made series in six groups (every day, sterilizing and
  hygiene, device service, stock, money and admin, insurance and tax): «بستن صندوق» (closes with the
  till), calls to no-shows, the daily sterilizer test with its checklist, the end-of-day unit
  disinfection, weekly waterlines, suction filters and medical waste, the sterilizer every 6 months,
  units and handpieces every 3 months, the fire extinguisher and emergency kit every 6 months, the
  monthly stock count (closes with the posted count), rent, bills, payroll, the social-security list
  (day 25, due by the next month's end) and the yearly tax return (end of «خرداد»).
- «کارهای تکراری» shows «کارهای آماده» with the usual ones ticked; one tap adds the ticked ones as
  ordinary series (`task_series.recipe` = the key), each changed, paused or deleted like any other.
  A recipe is added once per clinic.
- «راه‌اندازی مطب» has a step «کارهای تکراری مطب» that opens that page; it is done once the clinic
  has any series.
- A series repeating every N months may name the Jalali month its cycle runs on
  (`task_series.anchor_month`, migration 0124), so a yearly deadline falls in its month and not in
  the month it was added. The form shows «در کدام ماه» for every N > 1 months.

## Consequences
- The defaults name roles only; who does it stays per role and per person.
- The tax and insurance dates follow the usual Iranian deadlines; a clinic's accountant may change them.
