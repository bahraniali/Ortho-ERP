# 0306 The money of «پروندهٔ درمان»: one contract, the file's instalment policy and «ارائهٔ طرح»

- Date: 2026-11-10 (owner's «بساز», phase D, first half (P3), of the build brief of the review of 2026-11-10)
- Status: accepted. Owner's decision 2 of 2026-11-10: «ONE contract for the file; ONE instalment plan for the
  non-orthodontic treatments activated together». Review pm-reply.md («یک سیاست اقساط در سطح طرح … با ۲ یا ۳ گزینهٔ
  آماده: نقدی با تخفیف، ۳ قسط، ۶ قسط»; «سند قیمت‌دار … با تاریخ اعتبار»), sales.md and sales-reply.md («قیمت ثابت با
  تاریخ اعتبار»، «مرحلهٔ ارائه‌شده در قیف با مبلغ»، «پیگیری ۳ و ۷ روز»). Builds on 0298 (the plan), 0305 (the file),
  0304 (units and insurance), 0171 (contract before charge). The second half of phase D (orthodontics as a periodic
  row, offers merged into the file) is decisions/0307.

## Why
The plan's instalments were the first row's level terms, or a fixed 20% and three instalments on the page
(Show.tsx), so a file starting with a scaling offered «نقدی» for three implants. Nothing priced was given to the
patient before the start, prices moved under a patient who was still deciding, a proposed file was nowhere in the
funnel and nobody called back. A treatment started alone inside a file had its own contract beside the file's.

## Decision
1. **One contract per file** (`treatment_plan_rows.contract_part`, migration 0274; `treatments/fileContract.ts`).
   Every row activated from the file — from its page or as a single «شروع درمان» — joins the file's contract part.
   While that part's contract is unsigned, the contract (issued later, `treatment_contract@6`) lists all its rows; once
   it is signed, the next activation opens the next part, printed as «الحاقیهٔ N قرارداد طرح درمان» naming the signed
   contract, since a signed page never changes (decisions/0072). `planSiblings` reads the part, so a document,
   guardian signature and the charge on signature (`contractCharge.ts`) serve exactly the rows of that part. A single
   start that is the file's only row is part 1: its contract is the file's. The page's primary action issues the part
   still unsigned («صدور قرارداد طرح» / «صدور الحاقیهٔ قرارداد», `unsignedPart`).
2. **The file's instalment policy** (`plan.instalments`, clinic scope; `treatments/fileTerms.ts`, `fileMoney.ts`): the
   least advance (a percent or an amount), the most instalments per amount band, and 1–3 ready options (a count and a
   discount percent; count 1 = «نقدی»). Default: 20% down; up to 30 M tomans at most 3 instalments, above it 6;
   options «نقدی», «۳ قسط», «۶ قسط» with no discount; monthly. Options the band does not allow are not offered. «شروع»
   shows them with what each instalment comes to (`Components/plans/PaymentChoice.tsx`), or terms typed within the
   policy; the server checks the terms (422 `plan.down_payment` / `plan.count`) and alone computes an option's
   discount, kept as `payment_plans.cash_discount` and spread on the rows like the package discount, but not counted
   against what is left of it (`discountLeft`). One instalment plan per activation, as before. The policy has its own
   editor on «قوانین مطب» (`Components/plans/InstalmentPolicyEditor.tsx`).
3. **«ارائهٔ طرح»** (`plan_proposals`, `treatments/proposals.ts`, route `plans.propose`): the file's open rows
   (proposed and accepted) priced from their treatments today, each with quantity × unit price, the insurer's share or
   the reason it has none, the patient's part; the package discount, the payable, the ready options and the validity
   date (`plan.proposal_days`, default 30). The page is kept unchangeable in the patient's documents (kind «صورت‌حساب»,
   `treatment_proposal@1`), so the patient app lists it and it prints or saves as PDF; a signed link `/tp/<token>`
   (route `plans.proposal`, nothing about the patient in it) opens the same page and goes out by SMS when asked
   (`patient_notices` kind `plan_proposal`, through the clinic's wallet). A new proposal supersedes the earlier one
   (its link stops opening) and prices again.
4. **Prices frozen when proposed** (`treatments/proposalPrices.ts`): until `valid_until`, a row still as proposed (same
   treatment, teeth, level, units and insurance choice: its fingerprint) keeps its proposed price on the page, the live
   preview and at «شروع». A row changed since is priced again. After the day, a row whose catalogue price moved cannot
   start (422 `rows.<n>`) until the file is proposed again. The insurer's share is not frozen: the insurer sets it, and
   it is computed on the held price at activation.
5. **Funnel and follow-up**: a proposal opens two reception call tasks at 3 and 7 days (`proposal:<id>:3|7`). It is
   settled when the patient has answered: accepted once any of its rows is accepted or started, declined when none is
   left proposed and none was taken (row states of 0305, a file start, a single start); then its tasks close. The
   funnel (`reports/funnel.ts`, «عملکرد مطب» and the manager's dashboard) shows «طرح ارائه شد»: files proposed in the
   window, their amount, accepted (with amount and rate), declined, still open and expired.
6. **Migration 0274 only adds**: `plan_proposals`; `treatment_plan_rows.contract_part` (started rows of origin `plan`
   read 1, exactly the siblings 0298 gave them; others NULL, their own contract as before); `payment_plans.cash_discount`
   (0). No amount, cover, ledger entry, instalment plan or running treatment changes.

## Decided by the development team under the owner's go 2026-11-10; to review
- Later activations after the contract was signed are an **annex** (a new contract part, its own signed page), not a
  re-issue of the contract; before signature they simply join it.
- A single start in a file always joins the file's contract part (rows of origin `single` started before 0306 keep
  their own contract).
- The default policy (20% least advance; 30 M tomans → 3, above → 6; cash, 3, 6 with no discount): no clinic's price
  changes by itself; the manager sets a cash discount.
- Typed terms outside the policy are allowed to whoever may adjust payments (`payments.adjust`: owner, finance).
- «نقدی» is everything at once with no advance; an instalment option's advance is the least advance of its total.
- While a proposal is valid its options' discount percents hold, even if the policy changes.
- The proposal's validity defaults to 30 days, like offers.
- The insurer's share is not frozen with the price.
- The proposal page is a document of kind «صورت‌حساب» (the patient app lists it); «PDF» is the browser's print to PDF
  of that page, as for every page the system writes.
- «طرح ارائه شد» is a figure of the funnel report, not a new enquiry status on the leads board: a file may belong to
  a patient with no open enquiry, and the board's statuses stay the enquiry's.
- The proposal does not change the page's primary action (save → start → contract → visit): sales asked for no extra
  step at the desk; «ارائهٔ طرح» is its own card beside the money.

## Never
- Change a signed contract or an issued proposal page, freeze an insurer's share, take an option's discount from the
  client, or write money before activation.
