# 0152 — Tasks the clinic's records make and close by themselves

- Date: 2026-11-01 (the work on «ساخت مدیریت کارها (فاز ۳)»)
- Status: accepted. Phase 3.3 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner wants the most automation: the clinic's data already says when stock runs low, a lot is
about to expire, a doctor's month should be settled or a lab order is late for a visit. Until now
these were notifications (decisions/0104, 0111) that nobody had to close.

## Decision
- domain/tasks/fromData.ts runs four checks every ten minutes for each clinic: `stock_reorder`
  (the shopping list's order-by day has come and the item is on no draft invoice), `stock_expiry`
  (a lot still in stock expires within N days, 30 by default), `earnings_settle` (a doctor with an
  earning rule has not settled the last finished Jalali month; due on the 5th) and `lab_wait`
  (a lab-bound visit in the next three days whose order has not arrived; a front-office task on the
  patient).
- Each thing true now has a stable key; a key gets one task ever (`source = 'data'`,
  `source_ref = data:<check>:<key>`). A new episode has a new key (the day stock runs low, the lot's
  expiry, the month, the visit), so a task a person closed early is not made again for the same
  episode. When a key is no longer listed its open task closes with nobody as its closer.
- Each check is the clinic's own setting (`task_data_checks`): on/off, the role it is for, its days.
  Defaults: finance for stock and settlements, reception for the lab, all on (decided by the build
  thread under the owner's go 2026-11-01; to review). Set in «کارهای تکراری», with `tasks.manage`.
- `tasks.link` (migration 0122) keeps where «انجام» opens (`/inventory/shopping`, the item, `/earnings`,
  the patient); only a path inside the app is stored.
- Insurance and tax deadlines are calendar dates, not records: they are ready-made recurring tasks
  (3.6), not checks.

## Consequences
- The notifications of decisions/0104 and 0111 stay: a clinic can switch either off.
- 3.4 uses `link` for «انجام».
