# 0324 «تقسیم کار» step 1: «انتقال همهٔ کارها» and leave with a stand-in

- Date: 2026-11-13 (owner's ask: «گاهی user اخراج می‌شه یا قراردادش به پایان می‌رسه با مرخصی می‌ره یا دیر انجام می‌ده
  باید بتونیم کل کار یک یوزر رو به یک یا چند نفر تغییر بدیم»; answers to the development team's questions:
  «پیش‌فرض: کار برای همه است تا زمانی که مدیر کارها را اختصاص دهد», «بله» to the stand-in taking new work during leave).
- Status: accepted. Builds on 0154 (`tasks.oversee`), 0267 (a stage's role), 0300 (row actions), 0320 («کارهای تیم»,
  «نیازمند مداخله»). Points marked "to review" were decided by the development team under the owner's go 2026-11-13.
- Not in this step (the owner's later steps, in the order agreed): «مسئول پرونده» per patient, queues by type of work,
  the per-person report.

## Why
A person who leaves, whose contract ends or who goes on leave kept their tasks and enquiries; the manager could move
only one task at a time, and work left with an inactive colleague showed in nobody's list.

## Decision
1. **«انتقال همهٔ کارها»** on a person's line of «کارهای تیم» (domain/tasks/handover.ts `moveAllWork`, route
   `tasks.move_all`, `tasks.oversee` only): their open tasks, the enquiries they follow and their recurring tasks go, in
   one transaction, to one colleague, shared among several, or with nobody named back to everyone of the role (the
   owner's default). Shared among several, one patient's or one enquiry's work goes to one person (groups dealt in
   turn, earliest due first); an enquiry's follow-up task goes with its enquiry. A treatment stage's own task given to
   someone of another role goes to its role's pool instead (0267). Each moved task gets a `moved` history line and its
   late mark is cleared. Audited `staff.work_moved` with counts and ids.
2. **Deactivating a person who holds work** (settings, «غیرفعال») sends the manager straight to the hand-over with
   that person chosen. Their account is not touched by the hand-over itself.
3. **«مرخصی»** (domain/tasks/absences.ts, table `staff_absences`, migration 0283; routes `tasks.absences.store`,
   `tasks.absences.end`): from one day to another, with an optional stand-in. On its first day (the worker, or at once
   for a leave that starts today) the person's open tasks go to the stand-in, or with none to the role, each marked
   `tasks.covering_for`; a task made for them during the leave goes there too (`coverOf` in `createTask` and the
   enquiries' follow-up task). After the last day, or «پایان مرخصی», what is still `covering_for` them comes back. A task
   somebody took on by their own act (claim, referral, the manager's move) loses the mark and stays. A stand-in who is
   away too or no longer active is passed over (the role). Audited `absence.added`, `absence.started`, `absence.ended`.
4. **«کار همکاران غیرفعال»** is a new first line of «نیازمند مداخله» (oversight.ts): open tasks still held by an inactive
   colleague. Their line on «کارهای تیم» says «(غیرفعال)».
5. «اقدام اول» counts only the holder's own touches (claimed, no answer, referred, dropped), so a manager's move or a
   leave move does not look like work done.

## To review
- Enquiries move by their «مسئول پیگیری» only; enquiries during leave are not covered (their follow-up task is).
- Ten takers at most in one hand-over.
