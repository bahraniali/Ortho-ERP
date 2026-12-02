# 0150 — Front-office and back-office tasks, with checklists, subtasks and files

- Date: 2026-11-01 (the work on «ساخت مدیریت کارها (فاز ۳)»)
- Status: accepted. Phase 3.1 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
The owner (2026-11-01): a clinic's tasks are of two kinds. Front-office tasks belong to a patient's
record (a call, a missing document); back-office tasks are the clinic's own finance, admin and
logistics work, mostly repeated. Until now a task was a title, an optional patient and an assignee.

## Decision
- `tasks.kind` is `front` (about a patient or a lead, `tasks.lead_id`) or `back` (about the clinic,
  optionally a subject). Code that does not say defaults by what the task names; old rows without a
  patient became `back` (migration 0120).
- A back-office subject is a supplier, a stock item or a staff member by id (checked to be the
  clinic's), or a device, an account, a lease or another thing by a short label: the clinic has no
  table for its equipment or bank accounts yet, and a label is enough to find and group the work.
- Categories (domain/tasks/catalogue.ts) are a fixed list per kind for the alpha; they only group and
  filter. A clinic's own categories can come later without a migration.
- A checklist (at most 30 lines) and subtasks (one level, each with its own assignee and due day)
  are part of the job: «انجام شد» is refused while a line is unticked or a subtask open (decided by
  the development team under the owner's go 2026-11-01; to review). Code that knows the work is done
  closes tasks with `closeTasks` (by patient, lead, source ref or category) without that check.
- Files are sealed like patient files (domain/files `storeTaskFile`, folder `tasks`); adding and
  opening one is audited, since a front-office file may be a patient's paper.
- Whoever works the task (theirs, their role's pool, unassigned, or an owner) or wrote it may open
  its page (`/tasks/:id`); subtasks are written with `tasks.manage`.
- The task page and the new-task form live in the `setup` build file: the daily list stays as small
  as before (first load 219 KB).

## Consequences
- Recurring tasks (3.2) copy a checklist template into each new task.
- Phase 2's «تماس برگشتی» uses `source = 'call'`, `lead_id` and `closeTasks`.
