# 0108 — Retainers and long-term recall

- Date: 2026-10-31 (phase 9.3)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Decision
- A **retention plan** belongs to one patient. It records:
  - what each jaw wears: fixed, removable (Hawley), clear (vacuum) or none;
  - the day it started;
  - the months after the start at which the patient is checked.
- The months come from the clinic's policy `retention.schedule` (default 1, 3, 6, 12, 24) and can be
  changed for each plan.
- Each patient has one open plan; a new one closes the old.
- Each check is marked «انجام شد» or «رد شد» once, on the record's card «نگهدارنده».
  «پایان نگهدارنده» closes the plan.
- The worker (notification watch) reminds the patient with `retention.recall`, by default 7 days
  before each check (the rule's number). A check that is already overdue is reminded once too. A
  check that is marked is never reminded. Key: `retention:<plan>:<seq>`.
- «پیگیری بیماران» also lists the checks due within two weeks or overdue.
- A plan is started by hand, not when a treatment completes. Only the doctor knows the retainers,
  and an empty plan would recall patients wrongly.

## Consequences
- Migration 0082 (`retention_plans`, `retention_checks`).
- `addMonths` in lib/time.ts.
- The card is lazy (`Components/rare/`).
