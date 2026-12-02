# 0305 «پروندهٔ درمان»: the treatment plan becomes the patient's treatment file

- Date: 2026-11-10 (owner's «بساز», phase C (P2) of the build brief of the review of 2026-11-10)
- Status: accepted. Owner's decision 2 of 2026-11-10: «طرح درمان نه یک درمان جدا، که باندلی از درمان‌های قبلاً ایجاد
  شده باشه. در واقع طرح درمان، ترتیب درمان‌های لازم رو در یک پرونده درمان جمع می‌کنه» («موافقم» to that reading), and
  «شروع درمان باید فعال شدن طرح درمان باشه». Review pm-reply.md («پذیرش جزئی طرح: بله»), ux-reply.md (the coordinator's
  one screen), sales-reply.md (no row deleted for «نمی‌خواهد»). Builds on 0298 (the plan), 0299 (guided start), 0303
  (single start takes the planned row), 0304 (price units and insurance), 0308 (consultation, `consult.fee_credit`).

## Why
The plan and «شروع درمان» overlapped: a plan was a price form that started every row at once, a treatment started
alone was a second, separate thing that only joined the plan afterwards, and a patient who wanted the root canal now
and the implant next year had to have the implant's row deleted, which lost the offer the clinic made (20–60 million
tomans no one follows up). Nothing said which rows the patient had accepted.

## Decision
1. **Rows are proposed treatments.** Each row of a patient's general bundle is a treatment in state «پیشنهادی», made
   through the same pricing as «شروع درمان»: its price per unit (`services/unitPrice.ts`), its insurer's share and
   the reason it has none (`payments/patientCover.ts coverOutcome`), its doctor's share from the level; its doctor
   rule (`guidedStart.ts assertStartDoctor`), form answers, path and conditions are applied when it is activated,
   by the same `insertTreatment` / `coverTreatment` / `launchTreatment` as a single start. The file has no price,
   insurance or rule logic of its own; it holds the order, the states, the total and one package discount.
2. **Row states** (`treatment_plan_rows.state`, migration 0272; `domain/treatments/fileRows.ts`): پیشنهادی
   (`proposed`), پذیرفته (`accepted`), بعداً (`later`, with `follow_up_on` and one reception call task
   `plan_row:<id>` due that day, closed when the row leaves «بعداً» or starts), رد (`declined`, with a reason of the
   clinic's lost list, crm/outcomeReasons.ts, and «سایر» needs a note), شروع‌شده (`started`; the page then shows the
   treatment's own status: شروع‌شده، تمام‌شده، متوقف). A declined row is never deleted: a save replaces only proposed
   and accepted rows (the remove button is for a row written by mistake). An accepted row whose treatment, teeth,
   level, units or insurance choice changes goes back to «پیشنهادی». Rows put off or declined are not in the total,
   take nothing from the insurer's yearly limit, and are nobody's predecessor in the order (a declined root canal no
   longer blocks a started crown's first visit). Changes are audited `plan.row_state`; route `plans.row_state`.
3. **«شروع» = activating rows** (`planStart.ts`): the chosen rows, else the accepted ones, else, when none is marked,
   every proposed one (the patient accepted the whole file at the desk: the bottom bar says «پذیرش و شروع N درمان»).
   A row put off starts only when chosen; a declined row never. All or nothing, one transaction, request key, the
   doctor rule per row (0303), as before.
4. **A single start is a one-row activation** (`planRows.ts recordSingleRow`): «شروع درمان» writes its row into the
   file as `started`, taking the file's unstarted row of the same treatment and teeth — accepted first, then
   proposed, then put off; never a declined one, which stays as the patient's earlier answer — so there is no
   duplicate row and the file's «شروع» never starts it again.
5. **Money stays as it was, with two corrections.** One instalment plan for the rows activated together, charged row
   by row, waiting for the contract as before; one contract for every row started from the file page
   (`planSiblings`, origin `plan`), a single start keeps its own. The package discount is now given once over the file's
   activations (`plans.ts discountLeft`: the discount less what earlier instalment plans of the file took); before,
   a second start gave it again. `creditConsultFees` (0308) is called once in each activation's transaction (the
   file's and a single start's), so `consult.fee_credit` now takes effect when a clinic turns it on.
6. **The page is the file page** (`Pages/Plans/Show.tsx`, still in the `setup` file; first page 216 of 224 KB):
   header with the patient, the insurance bar (0304) and the consultation documents the file's treatments and the
   enquiry ask for (0308: «OPG: دارد/ندارد»); started rows; the proposed rows to edit, each with its state and
   «پذیرفت / بعداً / رد»; the rows put off or declined with «برگشت به پیشنهاد»; a fixed bottom bar with the total,
   the insurers' part, the discount, what is payable and ONE primary action by state: «ذخیرهٔ پرونده» → «شروع N
   درمان پذیرفته» / «پذیرش و شروع N درمان» → «صدور قرارداد طرح» → «نوبت …». Entry links read «پروندهٔ درمان».
7. **Migration 0272 only adds**: the state columns; started rows read `started`, unstarted rows `proposed` (readable
   and activatable as before). No amount, cover, ledger entry, `payment_plans` row or treatment changes; running
   treatments stay on their version. 0273 is unused.

## Seams for phase D (decisions/0306–0307)
`planStart.ts planOf` is the one place an activation's instalment plan is made, and `planSiblings` the one place the
contract's rows are chosen: one contract per file, the file-level instalment policy, orthodontics as a periodic row
and offers merged into the file belong there. `fileRows.ts` holds the states a «ارائه شد» funnel stage will read.

## Decided by the development team under the owner's go 2026-11-10; to review
- **A proposed row is not yet a `patient_treatments` record.** The brief allowed «a `patient_treatments` record, or
  the same insert path». The row already holds what a treatment needs (service, teeth, units, level, doctor,
  insurance choice) and becomes one through the same insert path at activation. A proposed record in
  `patient_treatments` would have to be filtered out of every list of treatments (about 110 queries in 60 files:
  the patient page, today's work, reports, earnings, tasks, the engine, the patient app), and one missed filter shows
  an offer as a running treatment. With rows, a proposed treatment cannot appear anywhere a treatment is listed: only
  `treatment_plan_rows` holds it, and every reader of unstarted rows (bundle card, close check, data health, gates,
  activation) now reads the state.
- With nothing marked accepted, «شروع» takes every proposed row (so the desk's one-tap flow of 0298 stays; sales:
  «پذیرش و شروع یک دکمه است»).
- «بعداً» keeps no reason list (the day and an optional note); «رد» uses the lost list of enquiries.
- Rows put off or declined do not keep the file open: it can be closed with them in it.
- The follow-up task is reception's, category «تماس», due at 10:00 of its day.
- A declined row is never taken by a single start: a new started row is added beside it.
- The contract stays as 0298 made it: one for every row started from the file page, whichever activation started
  it; a single start keeps its own (one contract per file, single starts included, is phase D).

## Never
- Delete a declined row, start a declined row, write money or a treatment record for a row before its activation,
  or change a started row's money.
