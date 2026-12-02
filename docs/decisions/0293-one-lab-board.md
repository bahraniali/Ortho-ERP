# 0293 One lab board

- Date: 2026-11-09 (the work on «یکپارچه کردن تنظیمات درمان», phase 5 of the owner's "one treatment page" plan)
- Status: accepted. The owner decided the shape in the Persian chat on 2026-11-09. Builds on 0203 (dental lab jobs),
  0290 (jobs made at signing), 0291 (the doctor's order, «در انتظار دستور پزشک»), 0292 (lab invoices), 0021 and 0034
  (ORTHO Lab's orders and its «لابراتوار» desk), 0150/0152 (the task list and the tasks the records make) and 0239
  (the dashboard per role).

## Why
- The lab work lived on two pages: the dental labs' jobs on «کار لابراتوار» (`/lab-work`) and ORTHO Lab's orders
  (aligners, plates) on the «لابراتوار» desk. Nobody saw all of the clinic's lab work in one place.
- What needs a person (an order to sign, a late lab, work back for delivery, an unpaid invoice) was only visible to
  whoever opened the page.

## Decision
- **One page, «لابراتوار»** (`/lab-work`, route `labwork.index`, `domain/labwork/board.ts`, page `LabWork/Index`):
  - every row has the patient, treatment, kind of work, lab, stage, due day, the amount owed to the lab, the invoice
    number and whether it is settled;
  - one stage vocabulary for both labs: «در انتظار دستور پزشک» ← «آماده ارسال» ← «ارسال‌شده» ← «رسیده و امتحان» ←
    «تحویل بیمار», and «دیرکرد» on a job out past its due day;
  - a stage filter and a lab filter (every lab, «لابراتوار ارتو», or one dental lab); old `?filter=out|done` links
    still open the matching stage;
  - on top: late jobs, orders waiting for the doctor's signature, work back in the clinic, and, only for
    `labwork.pay`, what the clinic owes the labs (each lab's positive balance) and how many invoices are overdue;
  - on a phone each row is a card; a dental job keeps its step buttons and its order slip on the board;
  - opened by `labwork.manage` or `labwork.pay` (finance reads it; the step buttons need `labwork.manage`).
- **ORTHO Lab's rows** come from the clinic's own cache of its orders (`lab_orders`), never a live call, and only
  while the clinic has the lab module. ORTHO Lab's stages map onto the board's: a draft is «آماده ارسال», review to
  production «ارسال‌شده», shipped «رسیده», with the lab's own word beside it. A row opens the desk's case page
  (`/lab/cases/:id`); «میز لابراتوار ارتو» on top opens the desk. Every desk route, `/lab` included, stays as it was
  for the lab's panel and the patient app.
- **One menu entry.** «کار لابراتوار», «حساب لابراتوارها» (finance alone) and the desk's «لابراتوار» became one
  «لابراتوار». It opens the board, or the desk when the board is closed to the person (no full clinic, no lab
  permission) but the clinic has ORTHO Lab. «مالی لابراتوار» (ORTHO Lab's own bills) stays.
- **Automatic tasks.** These are data checks of the task list (`domain/labwork/labTasks.ts` in
  `tasks/fromData.ts` CHECKS). The worker runs them every ten minutes. Each one's key makes one task. The task
  closes by itself when its reason ends. A clinic can switch each one off or give it to another role in
  «کارهای تکراری ← کارهایی که از اطلاعات ساخته می‌شوند».
  - `lab_sign`: an order waiting for the doctor's signature. The task goes to the job's doctor, else the role
    (default «پزشک»). It closes once the order is signed.
  - `lab_late`: a job past its due day. Reception gets «با لابراتوار تماس بگیرید». There is one task per due day.
    It closes when the work comes back or the due day moves.
  - `lab_back`: a job back in the clinic and the patient has no visit booked. Reception gets «برای ویزیت تحویل نوبت
    بدهید». There is one task per return. It closes when a visit is booked or the job moves on.
  - `lab_invoice_overdue`: a lab invoice unsettled after its due day. The task goes to finance. It closes once the
    invoice is settled.
- **The patient's SMS.** «کار لابراتوار شما به مطب رسید» goes through the visit notices' outbox and the clinic's
  wallet at Core (`patient_notices`, kind `lab_ready`). It is queued when a job comes back, once per return. It
  needs the clinic policy `labwork.ready_sms` (off by default; «پیامک» or «ربات، بقیه پیامک») and a connected wallet.
  The patient's timeline shows it.
- **The dashboard card «لابراتوار»** is per role. The doctor sees the orders to sign first (their own patients' jobs
  when their role is the doctor's). Reception and the assistant see work back and late. Finance sees what is owed
  and the overdue invoices. The owner sees everything. Finance now has the card.
- **The three-day reminder covers dental jobs.** The worker's «lab.not_ready» warning and the `lab_wait` task now
  also count a dental job not back yet («آماده ارسال» or «ارسال‌شده», as booking already did, 0290). They run in
  every clinic. ORTHO Lab's orders still count only with the lab module.

## Decided by the development team under the owner's go 2026-11-09; to review
- The board lives at `/lab-work` under its old route name, so every link to it (dashboard, tasks, «نیاز به توجه»)
  keeps working; `/lab` (the lab's panel sends doctors there) still opens the desk's case list.
- ORTHO Lab's rows are the orders recorded in this clinic (`lab_orders`). Cases opened on the desk itself live only
  at the lab (0034: the desk keeps nothing here), so they are reached through «میز لابراتوار ارتو», not as rows.
  Reading the desk live would make the board wait on the lab and show one doctor's cases at a time.
- ORTHO Lab bills the doctor itself (0021), so its rows show no amount or invoice here; they are on «مالی لابراتوار».
- An ORTHO Lab order is never «دیرکرد» or «در انتظار دستور پزشک»: the clinic keeps no due day or order of its own for it.
- «رسیده» needs a booked visit to close its task, not delivery: the task is about the appointment. A visit booked and
  then cancelled does not make the task again (one task per return).
- The SMS names only the clinic and the patient's first name, not the work, like the visit notices.
- What is owed sums each lab's positive balance; a lab's credit does not lower another lab's debt.
- Default roles: the order's task goes to the doctor (`clinician` when the job has none), late and back to reception,
  the overdue invoice to finance.
- Finance may open the board, but only with `labwork.manage` can a person move a job there.
