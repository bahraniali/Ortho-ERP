# 0260 One open task per reason, and no task left for a finished stage

- Date: 2026-11-08
- Status: accepted. Owner's go 2026-11-08 («بله» to phase 1 of the integration design). Design: «طراحی یکپارچگی ماژول‌ها», phase 1.

## Decision
- `tasks.open_ref` (migration 0210) is a stored column equal to `source_ref` while the task is open and NULL
  once done; `UNIQUE (clinic_id, open_ref)` allows one open task per reason and any number of closed ones.
  `createTask` returns the open task's id instead of making a second (and after losing a race on the key).
- The migration closes older duplicate open tasks first, keeping the oldest, done by nobody.
- Every engine task names its reason: `stage:<sid>:enter:<n>`, `stage:<sid>:outcome:<key>:<n>`,
  `stage:<sid>:sla`; a missed visit's follow-up is `appt:<id>:no_show`.
- `finishStage` closes the tasks of that stage visit before running the outcome's actions (the outcome's own
  tasks are new work and stay open); `cancelInstance` closes every open task of the instance's stages. The
  closer is the person who finished or stopped it. Tasks have no «cancelled» status, so they are marked done.

## Why
The design's gap G2 and G6: a stopped treatment left «ثبت سفارش در لابراتوار» and deadline alerts open, and
nothing in the database stopped two open tasks for one missed visit.
