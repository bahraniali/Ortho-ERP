# 0317 Path steps that are not visits: «کار لابراتوار» and «کار مطب», each waiting or beside the next

- Date: 2026-11-12 (owner's go on the panel's design: «لابراتوار هم یک جلسه در جلسات است … با انتظار یا بدون انتظار»;
  «لزوما این مسیر درمان همشون جلسه نیستن … قرارداد، کار لابراتواری، رضایت‌نامه … جا باز کنیم»; «مشخص کنیم که هر
  مرحله آیا قفل میشه یا میتونه موازی با مرحله بعد پیش بره»)
- Status: accepted. Builds on 0290 (lab works), 0296/0315 (the list), 0312 (companions).

## Why
An implant is surgery, abutment, scan, lab work and delivery; a crown waits for the lab; a treatment needs a part
ordered or a call made. The list could only say visits and companions, so this lived in the builder or nowhere.

## Decision
1. **A row carries at most one kind field** (sessionShape.ts): `link` (0312), `lab` `{work, wait}`, `task` `{role,
   due_days, wait}`; a row with none is a visit. Keys `link_`/`lab_`/`task_<n>`; such rows happen once, no window.
   A later kind (contract, consent, decision point) is one more field, so no stored list ever moves.
2. **«منتظر بمان»:**
   - a waiting task is a `task` stage: the path stops until its role marks it done;
   - a parallel task is a `create_task` on the way on («انجام شد»/«بعدی») of the stage above it; it cannot be first;
   - a lab row orders its work after the visit above it (the list sets every work's `order_after`, which
     labwork/sessionOrders.ts already reads); a waiting one holds the treatment's own next visit (`needs_lab`: staff
     are warned, online booking waits, decisions/0111). A visit under no lab row, and every general visit, keep
     their own switch (an aligner delivery waits for ORTHO Lab's order);
   - visits always wait for the one before them: running two visits side by side needs parallel branches in the
     engine, which this release does not add (to review).
3. Only visits, companions and waiting tasks become stages; a path read back gives the same list (parallel tasks
   from their `create_task`), so such a path stays «generated».
4. **The move:** at start every list gets a lab row for each work's old «سفارش بعد از», waiting when the visit after
   it waited for the lab (`giveListsTheirLabRows`, idempotent). A caller that still sends `order_after` the old way
   gets rows made the same way when it saves.
5. The page: «کار مطب» and «کار لابراتوار» beside «جلسهٔ تازه»; removing a work removes its rows; the lab card no longer
   picks visits. Doctor fees «per session» count signed clinical sessions, so lab and staff rows never count.

## To review
Decided by the development team under the owner's go 2026-11-12; to review: visits side by side; a parallel task after
a repeated visit is made when the doctor moves on, not every round; a hand-made path whose only extra is a
`create_task` on a «done» outcome now reads as a list (phase 4 turns such paths into lists).
