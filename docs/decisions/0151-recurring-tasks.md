# 0151 — Recurring tasks and late alerts in two steps

- Date: 2026-11-01 (the work on «ساخت مدیریت کارها (فاز ۳)»)
- Status: accepted. Phase 3.2 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner (2026-11-01): most back-office work repeats on a schedule (closing the till, counting stock,
servicing the autoclave, paying rent), and a late task should be told first to its person, then to
the manager.

## Decision
- «کارهای تکراری» (`task_series`, migration 0121, domain/tasks/series.ts): a title, kind, category,
  a named subject, a role, a checklist and a repeat: daily (every N days, by default only on the
  clinic's working days, read from its recorded hours, Friday off when none), weekly (a weekday,
  every N weeks) or monthly (a Jalali day, every N months; 12 = yearly; 31 = the month's last day).
  A due time (20:00 by default) and an optional number of days to show it early.
- The worker makes each occurrence as an ordinary task (`source = 'recurring'`,
  `source_ref = series:<id>:<day>`) with its own copy of the checklist, once, under the series row's
  lock. Missed occurrences are not made later, only the last due one: a worker that was down for a
  week makes one «بستن صندوق», not seven. A new occurrence never touches the previous task.
- A series names only label subjects (device, account, lease, other): it outlives a supplier or a
  staff member it could point at.
- Switching a series off pauses it; switching on or editing starts again from today. Deleting it
  keeps the tasks it made. Written with `tasks.manage`, audited.
- Late tasks (domain/tasks/late.ts): when an open task passes its due time its person (or everyone
  in its role's pool) gets `task.late`; when it is still open N hours later the roles of
  `task.escalated` get it (owner by default; 24 hours, set in «تنظیمات ← اعلان‌ها», decided by the
  development team under the owner's go 2026-11-01; to review). Each step once per task
  (`tasks.late_at`, `escalated_at`). Tasks already late when this arrived are marked told, so the
  first tick does not flood. `notify` gained `staffIds` for people an event is for by its nature.

## Consequences
- The ready-made recurring tasks (3.6) are series with a `recipe`.
- «امروز من» (3.5) shows the late ones first.
