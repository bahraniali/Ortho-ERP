# 0153 — «انجام» opens the work's page, and saving it closes the task

- Date: 2026-11-01 (the work on «ساخت مدیریت کارها (فاز ۳)»)
- Status: accepted. Phase 3.4 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
A task like «بستن صندوق» is done on another page; ticking it afterwards is a second step people
forget, and then the task looks late although the work was done.

## Decision
- A task may name the clinic action that finishes it (`tasks.done_when`, migration 0123,
  domain/tasks/doneWhen.ts): `till_closed`, `stock_counted`, `purchase_posted` (clinic-wide) or
  `payment_recorded` (one patient). Recurring tasks carry it into each occurrence (clinic-wide only:
  a series names no patient).
- Saving the action closes the open tasks waiting for it, inside the action's transaction when it
  has one, with the saver as the one who did it: closing a day's till closes «بستن صندوق» due that
  day or earlier, never tomorrow's; a patient's payment closes only that patient's tasks. The action
  is the work, so the checklist is not asked for.
- «انجام» on the list and the task page opens `actionLink`: the task's own link (data tasks, 0152),
  else the action's page, else the patient's record. Only in-app paths are stored (not `//host`,
  `/\host` or another site).
- «کارها» moved to Pages/Tasks/Index.tsx in the `setup` build file: it is opened from the menu or
  «امروز» after the first page has fetched that file, and the first load stays under its 220 KB.

## Consequences
- More actions (a call's result, a booked visit, a document) can join the list with one line in the
  action that saves them; phase 2's call result closes its tasks with `closeTasks` today.
