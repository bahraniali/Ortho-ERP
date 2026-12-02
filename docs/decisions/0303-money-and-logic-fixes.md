# 0303 Money and logic fixes of the plan, the visit fee and the lead's booking (phase A)

- Date: 2026-11-10 (owner's «بساز» for the review of 2026-11-10, phase A: P0)
- Status: accepted. Evidence: the review's pm-reply.md (points 1 and 3), ux-reply.md (agreements, P0 row) and
  sales-reply.md (P0 row). Builds on 0298 (the plan), 0299 (guided start), 0172 (advances), 0073 (the visit fee),
  0233 (consultation visits and leads), 0300 (data health). No migration (0270 unused).

## Why
Six bugs wrote money or the funnel wrong: a treatment started alone added a second row beside its planned row, so the
plan's total counted it twice and «شروع طرح» started it again; «شروع طرح» skipped the doctor rule «شروع درمان» keeps;
the plan's discount read the first row's cap only; a visit closed by the doctor's signature (left at «حاضر در مطب»)
never charged its fee; an advance applied only to the first row's treatment, and none at all when it reached the
total; a lead became «نوبت گرفت» by a drag, a button or a call's result with no visit on the calendar («نوبت گرفتن یک
event مهمه که باید به درستی ثبت شده»).

## Decision
1. **A single start takes the planned row** (`treatments/planRows.ts recordSingleRow`): the open plan's unstarted row
   of the same treatment on the same teeth (equal sets, or either naming none; an exact match first) becomes the
   started row, keeping its place, with the money frozen at start, and is marked `single` (its own contract and
   instalments, as before). Other teeth: a new row, as before.
2. **«شروع طرح» keeps the doctor rule** (`planStart.ts`): each row passes `assertStartDoctor`; a row left «بعداً» or
   with a doctor not allowed for it stops the start under `rows.<n>`. «بعداً» stays allowed while editing the plan.
3. **The plan's discount cap is the lowest** `pricing.discount_caps` among all its rows' treatments, started or not.
4. **The fee on every move to «انجام‌شده»** (`scheduling/transitions.ts setStatus`): the only place a status changes
   now charges the fee, so «انجام شد», the session signature and any later path all charge it; the ledger's ref
   `appointment:<id>` keeps it once. `completeVisit` no longer charges by itself.
5. **Advances across the plan** (`payments/advances.ts`, `payments/plans.ts`): a treatment plan's instalment plan
   takes the open advances of any of its rows' treatments (and those for no treatment), oldest first while they fit in
   the total; a payment is never split, so one that would pass the total stays a credit. Advances equal to the total
   make one paid instalment and the plan is settled.
6. **«نوبت گرفت» and «مشاوره شد» only from the calendar** (`crm/leads.ts`): `setLeadStatus` refuses both (422 on
   `status`); a call's «نوبت گرفت» is kept in the lead's log only (`logLeadCall`). On the screens the board's drop on
   «نوبت گرفت», the lead page's «نوبت گرفت» step and a call's «نوبت گرفت» open the lead's booking (`?book=1`, which
   makes the record first when there is none, as «نوبت مشاوره» did); «مشاوره شد» is no longer a target. The visit
   booked moves the lead (`linkConsultVisit`), the visit done moves it on (`markConsulted`).
7. **«سلامت داده» lists what the old code left** (`tasks/integrityChecks.ts`, `system/dataHealth.ts`), never fixing it:
   a visit still «حاضر در مطب» after its day (link to that day's calendar; «انجام شد» charges the fee); a plan row
   doubled by a single start (link to the plan, where the manager removes the row and saves: that save is the
   confirmation); a lead «نوبت گرفت» with no upcoming or checked-in visit (link to the lead: book it or move it back).
   No record is changed by a migration.

Decided by the development team under the owner's go 2026-11-10; to review:
- a planned row and a single start are «the same» when the treatment matches and the teeth are equal or either names
  none; a row for teeth 15 and 17 is not taken by a start on 15 alone (it is listed by nothing; phase C's row states
  will split it);
- the duplicate row is removed on the plan page rather than by a button on «سلامت داده»;
- a patient's call (no lead) with «نوبت گرفت» only reloads, as before: it moves no lead.

## Not changed
Ortho.ir's webhook still marks its lead «نوبت گرفت» (phase F, decisions/0309, books it as a real visit). Started rows,
`payment_plans`, ledger rows and running treatments are untouched.
