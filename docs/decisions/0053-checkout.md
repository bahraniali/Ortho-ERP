# 0053 — Check-out and the next visit's three suggestions

- Date: 2026-10-30 (phase 1.5 «روز ویزیت»; the owner's go the same day)
- Status: accepted

## Context
The next monthly visit is best booked while the patient is still at the desk. The process already
knows the next stage and its window (for example 28 to 42 days after this visit), but the desk had to
open the calendar and search for a time by hand.

## Decision
- One «خروج بیمار» on every open visit in «امروز» (`POST /visits/:visit/checkout`, `stages.work`):
  - a visit from an appointment leaves through that appointment («انجام شد», with the stage's
    outcome when the stage has more than one);
  - a walk-in or an emergency is closed as done.
  The unit is freed and an open doctor call is withdrawn, as for any closing visit. The label is not
  «خروج» alone, which is the sidebar's sign-out.
- Then, for whoever may book (`appointments.manage`), the modal shows the patient's next stage that
  still needs an appointment, its window and three times (`GET /visits/:visit/next.json`):
  - from tomorrow, inside the window (30 days ahead when the stage has none);
  - the first free time of each of the first three days that have one, so the choices differ by day;
  - the visit's doctor first, any doctor when theirs has no three days free.
  One tap books it through the normal booking, which checks every rule again. «بعداً» leaves the
  stage in «منتظر نوبت» as before. A patient already gone has «نوبت بعد» on their row in «رفته‌ها».
- Until phase 2.1 separates the end of a visit from the end of its stage, leaving a stage's visit
  completes the stage, so it needs someone who may work that stage (the process names the role,
  usually the doctor). Anyone else is told so in words, instead of the engine's bare 403.

## Consequences
- Reception cannot check out a monthly visit by itself until phase 2.1; the doctor presses «خروج
  بیمار» (or «انجام شد» in the calendar) and reception books from «نوبت بعد».
