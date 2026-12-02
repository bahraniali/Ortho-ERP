# 0154 — «امروز من» and the manager's view of everyone's tasks

- Date: 2026-11-01 (the work on «ساخت مدیریت کارها (فاز ۳)»)
- Status: accepted. Phase 3.5 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The task list showed an owner every task of the clinic, so nobody had a list of just their own
day, and a manager had no way to see who is overloaded or to hand a task to someone else.

## Decision
- «کارها» is now «امروز من»: everyone, the owner too, sees their own tasks, their role's pool and
  tasks nobody owns, grouped late, today, this week and later/no deadline.
- New permission `tasks.oversee` «دیدن بار کاری همه و جابه‌جایی کارها», on the owner role by default
  and per role or per person like every other permission (decided by the development team under the
  owner's go 2026-11-01; to review).
- «کارهای همه» (`/tasks/team`, domain/tasks/workload.ts): one card per active staff member (also
  those with nothing open, so the manager sees who is free), per role pool and «بدون مسئول», with
  open, late and today's counts; a card opens its tasks, and one tap moves a task to a person or a
  role's pool.
- A moved late task is told to its new person again (`late_at` cleared); the manager is not told
  twice (`escalated_at` kept). Every move is audited `task.reassigned` with from and to.

## Consequences
- The board counts on each read; a clinic of a few dozen staff and a few hundred open tasks reads
  it in one query each for tasks and staff.
