# 0298 «طرح درمان»: one plan for combined treatments

- Date: 2026-11-09 (owner's go for the treatment architecture and UX overhaul, phase 4)
- Status: accepted. Owner's decision 2 of 2026-11-09 (brief, arch-2026-11-09): the general bundle (0199) becomes the
  patient's treatment plan; each row is tooth(s) + treatment + doctor with its own price, insurance share and
  doctor's share; total = sum of rows plus an optional package discount; one contract and one instalment plan; rows
  may have different doctors; orthodontics stays separate («ارتودنسی یک درمان کاملا جداست»). Builds on 0199
  (bundles), 0118 (FDI teeth), 0297 (conditions as prerequisites, tasks), 0224 (insurance choice), 0132 (discount
  caps).

## Why
Scenario 3 of e2e/BASELINE.md (root canal + crown on 14 by doctor A, filling on 36 by doctor B) needed three separate
«درمان جدید», had no total and no single contract, nothing said the crown comes after the root canal, and every
session asked again for the teeth written at the start.

## Decision
- **Rows** (`treatment_plan_rows`, migration 0260): bundle, order (`seq`), treatment, doctor, teeth (JSON FDI), price
  level, with/without insurance, amount, insurer's share, doctor's share, patient's part, the started treatment and
  its instalment plan, origin `plan` / `single` (a treatment started alone into a general bundle) / `migrated`.
  `treatment_bundles` gains `discount`, `discount_reason`, `written_by`; `payment_plans` gains `bundle_id`.
- **Prices are never typed**: each row is priced from its treatment's level (`plans.ts rowPrice`), the insurer's share
  from the patient's cover as «شروع درمان» computes it, the doctor's share from the level. The only money typed is
  the package discount, within the editor's `pricing.discount_caps` (as offers) and never above the patients' parts.
- **Teeth live on the treatment** (`patient_treatments.teeth`, written at every start; start-up fills old ones from
  the form's «دندان‌ها», `planMove.ts`). The session's tooth fields start with them (`clinical/defaults.ts`).
- **Order rules** on the treatment (`definition.order`: «بعد از <treatment> روی همان دندان، دست‌کم N روز», the
  treatment page's «پیشرفته › ترتیب در طرح درمان»). A plan shows and starts its rows in that order whatever order
  they were written in (`planOrder.ts`, a stable topological sort; a cycle falls back to the written order). A row
  whose predecessor is not completed gets a blocking prerequisite on its first session (`planGates.ts`, injected
  through `policyPrerequisites`, overridable by a doctor as a clinical rule with a reason); its card says
  «در انتظار درمان قبلی طرح» instead of «نوبت بدهید». When the predecessor completes, a reception task «نوبت …»
  opens with the first allowed day; booking earlier than `min_days` is refused for patients and needs a reason from
  staff.
- **«شروع طرح»** (`planStart.ts`): every row not started, in order, in one transaction under a request key
  (`plan.start`), each through the same steps as «درمان جدید» (`store.ts insertTreatment`, `coverTreatment`,
  `launchTreatment`), and one instalment plan for the patients' parts less the discount. Its charges are written per
  row (`ledger.ts chargePlanRows`, the discount spread over the rows) so earnings stay per doctor
  (`earnings.ts splitPlanCollections`), and wait for the contract as before (`contract.before_charge`).
- **One contract**: `treatment_contract@4` and `treatment_plan@2` list every row with its teeth, doctor, level, price,
  insurer's and patient's share, the discount and the instalments when the treatment is in a plan. A document signed
  for one row serves its sibling rows (`documentValidity.ts`, consent facts), and signing it charges the whole plan.
- **Ready-made plans** («بسته‌های آماده», `plan_templates`, migration 0261, Settings): a name and the clinic's
  treatments in order; on the plan page they only add rows. Suggestions are offered only when the clinic has
  treatments whose names match («ایمپلنت کامل», «درمان ریشه و روکش»); no prices, nothing made by itself.
- **Who**: whoever has `offers.manage` or `treatments.manage` writes rows (the doctor in the consultation, from the
  session page's «طرح درمان»); the discount needs `offers.manage`; «شروع طرح» needs `treatments.manage`.
- **Existing general bundles** are plans in place: migration 0260 copies each treatment of a general bundle into a
  `migrated` row with the money it was charged; nothing recorded changes. A closed bundle shows read-only.
- **First page**: the plan page is in `setup` (client/src/lib/chunks.ts); the patient page, bundle cards, stage
  card and session page gained a link and a chip (first page 217 KB of 224).

## Decided by the development team under the owner's go 2026-11-09; to review
- Rows without teeth share every tooth for «روی همان دندان»; a rule names the earlier treatment by code.
- The order gate holds only the row's first session (later sessions follow the treatment's own path).
- A discount above the editor's cap is refused (the manager enters it) instead of waiting for approval as offers do.
- The doctor's share of a row is the level's share at the row's price; a migrated row's patient part is its amount
  less the insurer's share.
- Rows added after «شروع طرح» get their own instalment plan when started; the first plan is not rewritten.
- Siblings for a shared contract are rows of origin `plan` only (a treatment started alone keeps its own contract).
- Starter suggestions are matched by words in the clinic's treatment names, not by codes.
- A doctor saving a plan first is recorded as its writer (`written_by`).
