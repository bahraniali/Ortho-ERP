# 0307 «پروندهٔ درمان»: orthodontics as a row, and «پیشنهاد درمان» merged into the file

- Date: 2026-11-10 (owner's «بساز», phase D, second half (P4), of the build brief of the review of 2026-11-10)
- Status: accepted. Owner's decision 2 of 2026-11-10: «ارتودنسی می‌تواند ردیف پرونده باشد و هنگام فعال‌سازی باندل دوره‌ای
  خودش را اجرا کند: بیمار زیبایی که طرحش ارتودنسی شد در یک پرونده می‌ماند» and «پیشنهاد درمان در پرونده ادغام می‌شود: پیشنهاد
  همان پرونده در وضعیت پیشنهادی است (خدمات جانبی، گزینه‌های الف و ب)»; earlier «ارتودنسی یک درمان کاملا جداست» (2026-11-09).
  Review pm.md §6, pm-reply.md, ux-reply.md, sales-reply.md (all three: orthodontics a `periodic` row; options per row).
  Builds on 0199 (bundles), 0132/0188/0190 (offers), 0298 and 0305 (the file). Runs beside 0306 (the file's money).

## Why
A cosmetic enquiry whose plan is orthodontics plus veneers got two papers: the file could not hold orthodontics
(`checkRow`: «ارتودنسی و مشاوره جدا هستند»), and the offer, which had extras, A/B levels, a discount waiting for
approval and a patient-app choice, was a second, parallel way to propose the same treatments. The desk had two places
to write a proposal and the patient two totals.

## Decision
1. **Orthodontics is a `periodic` row** (`treatment_plan_rows.kind`, migration 0275; `treatments/periodicRows.ts`). It is
   written, ordered, accepted, put off or declined like any row and counted in the file's total; beside the total the
   page says «ارتودنسی: X، پیش ٪ و N قسط، جدا» (`PlanPage.periodic`). At most one orthodontic row is open in a file.
2. **Activating it starts orthodontics exactly as «شروع درمان» does**: the treatment goes to a periodic bundle of its own
   (`insertTreatment` with no bundle → `placeInBundle`), its cover is its own, its instalment plan is its own
   (`services/store.ts startPlan`, from its level's terms or the sheet's `periodic_plan`), its contract is its own
   (`planSiblings` leaves periodic rows out), and the file's package discount never applies to it. The row stays in the
   file, linked to the treatment. A single «شروع درمان» of orthodontics takes the file's proposed orthodontic row and
   never adds one; running orthodontic treatments and bundles are untouched.
3. **Offers merge into the file** (`treatments/fileOptions.ts`, `fileDiscount.ts`, `fileApp.ts`):
   - *extras* («خدمات جانبی»): `treatment_plan_rows.extras`; a row's price is its level per unit plus the extras' uses
     beyond what the level includes, priced by `services/quote.ts` as offers were; a row started with extras keeps its
     quote on the treatment (`patient_treatments.price`), so `extraCharges.ts` does not charge them again;
   - *A/B options*: `treatment_plan_rows.levels`, the treatment's other levels offered beside the chosen one, each priced
     like the row on the page;
   - *approved discount*: a package discount above the editor's cap is saved waiting (`treatment_bundles.discount_awaiting`)
     instead of being refused, someone whose cap covers it approves it (`plans.approve_discount`, audited
     `plan.discount_approved`), and the file cannot be activated while it waits; the same amount saved again stays approved;
   - *patient-app view*: `GET /api/app/v1/file` (the open file's proposed and accepted rows, the patient's wording and
     prices) and `POST /api/app/v1/file/rows/:row/choose {level}` (audited `plan.chosen_in_app`, the desk's
     `offer.chosen_in_app` notification with «پروندهٔ درمان»); docs/lab-api.md.
   - *entry points*: the record's and the consultation's «پیشنهاد درمان» card no longer makes offers; it lists the offers
     made before, and its action opens «پروندهٔ درمان».
4. **Existing offers stay readable, not migrated.** `treatment_offers` is untouched; the card shows them as
   «پیشنهادهای پیشین», and an open one can still be withdrawn, have its discount approved, be chosen in the app
   (`/api/app/v1/offers`) and start its treatment with its frozen prices until it expires (30 days at most). Converting
   them would mean re-pricing JSON quotes in SQL and moving each offer's own discount into a file-wide one, which changes
   what the patient was quoted; letting them run out keeps every quote as given.
5. **Migration 0275 only adds**: `kind` (general), `levels`, `extras`, `chosen_in_app_at` on rows; `discount_awaiting` (0),
   `discount_approved_by/_at` on bundles. No amount, cover, ledger entry, `payment_plans` row, offer or treatment changes.

## With the file's money (decisions/0306)

- An orthodontic row takes no contract part (`contract_part` stays NULL): it has its own contract, so it is never in the
  file's contract or annex, nor in the instalment plan made from the payment options (`plan.instalments`); the start
  sheet shows the file's options for the general rows and orthodontics' own terms beside them.
- A proposal holds a row's price with its offered levels and extras: both join the row's fingerprint
  (proposalPrices.ts), only when the row has any, so rows without them keep the fingerprint 0306 gave them. The held
  amount covers the level and the extras together; the extras keep today's lines and the level takes the rest
  (`withHeldPrice`, fileOptions.ts).

## Offer features and where they went
| Offer feature | In the file |
|---|---|
| levels on offer, patient chooses | row `levels`, page options, app `/file` choice |
| extras with uses | row `extras`, quote frozen at activation |
| discount waiting for approval | file discount `discount_awaiting`, `plans.approve_discount` |
| price held 30 days on its version | the proposal's frozen prices and validity date (0306, D1) |
| instalments per offer, «اقساطی / یکجا» in the app | the file's instalment options (0306); the app chooses only the level |
| pre-invoice per offer (0262) | the priced proposal document (0306) |
| group of offers, one total | the file is the group |
| lost revenue of offers in reports (0138) | old offers still counted; declined rows feed the «طرح ارائه شد» stage (0306) |
| profit hidden without `reports.view` | the file shows no profit at all |

## Decided by the development team under the owner's go 2026-11-10; to review
- Old offers are shown read-only and run out, not converted into file rows (above). The `offers.store` and
  `offers.preview` routes stay for one release so a page left open still saves; no screen calls them.
- The app chooses a row's level only; how to pay is the file's (0306), not picked per row as offers' «اقساطی / یکجا».
- A level the patient picks in the app does not move an accepted row back to «پیشنهادی»: the patient chose it.
- One orthodontic row per file; a periodic row is allowed even while another orthodontic treatment runs (the desk's call).
- Orthodontics in «بسته‌های آماده» and in a treatment's order rules is allowed, as for any row.
- The package discount's cap is a percent of the general rows' part; orthodontics never takes it.

## Never
- Put orthodontics in the file's instalment plan, contract or package discount; change a running orthodontic treatment
  or bundle; rewrite an offer; activate a file whose discount waits.
